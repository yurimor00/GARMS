import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { criarLogger } from '@garms/common';
import { criarServicoAlertas, lerLocaisTomorrow } from '../src/alertas.js';
import { criarApp } from '../src/app.js';
import { criarCobertura, lerEntradasTomorrow } from '../src/cobertura.js';
import { lerConfig } from '../src/config.js';
import { criarTratamentoEventos } from '../src/eventos.js';
import { criarServicoMeteorologia } from '../src/meteorologia.js';
import { meteoIndisponivel } from '../src/openMeteo.js';
import { PREVISAO, eventosFalsos, openMeteoFalso, redisFalso } from './falsos.js';

const logger = criarLogger({ servico: 'weather-sapi', nivel: 'silent' });
const CHAVE = 'chave-de-teste';
const TOMORROW_LOCAIS = 'garms-ponta-delgada=37.74,-25.67|Ponta Delgada|Portugal';

function montar() {
  const openMeteo = openMeteoFalso();
  const redis = redisFalso();
  const eventos = eventosFalsos();
  const meteorologia = criarServicoMeteorologia({ openMeteo, redis, eventos, logger });
  const alertas = criarServicoAlertas({ locais: lerLocaisTomorrow(TOMORROW_LOCAIS), redis, eventos, logger });
  const cobertura = criarCobertura(lerEntradasTomorrow(TOMORROW_LOCAIS));
  const app = criarApp({ logger, chaveInterna: CHAVE, meteorologia, alertas, cobertura, versao: '0.1.0' });
  const pedir = (metodo, caminho) => request(app)[metodo](`/api/v1${caminho}`).set('X-Internal-Api-Key', CHAVE);
  return { app, openMeteo, redis, eventos, pedir };
}

describe('Weather SAPI: app', () => {
  it('/health e /health/live respondem 200 sem chave interna, mesmo com o Redis em baixo', async () => {
    const { app, redis } = montar();
    redis.falhar = true;
    const saude = await request(app).get('/health');
    expect(saude.status).toBe(200);
    expect(saude.body).toMatchObject({ estado: 'ok', servico: 'weather-sapi', versao: '0.1.0' });
    expect((await request(app).get('/health/live')).status).toBe(200);
  });

  it('sem X-Internal-Api-Key: 401 NAO_AUTORIZADO (regra 1)', async () => {
    const res = await request(montar().app).get('/api/v1/forecast?latitude=1&longitude=1');
    expect(res.status).toBe(401);
    expect(res.body.codigo).toBe('NAO_AUTORIZADO');
  });

  it('uma rota que não existe dá 404 no formato Erro', async () => {
    const res = await montar().pedir('post', '/nao-existe').send({});
    expect(res.status).toBe(404);
    expect(res.body.codigo).toBe('NAO_ENCONTRADO');
  });
});

describe('GET /forecast', () => {
  it('por coordenadas: 200 com a Meteorologia do contrato', async () => {
    const { pedir, openMeteo } = montar();
    const res = await pedir('get', '/forecast?latitude=37.7412&longitude=-25.6756');
    expect(res.status).toBe(200);
    expect(res.body).toEqual(PREVISAO);
    expect(openMeteo.previsao).toHaveBeenCalledWith(37.74, -25.68);
  });

  it('por cidade: usa a primeira do geocoding', async () => {
    const { pedir, openMeteo } = montar();
    const res = await pedir('get', '/forecast?cidade=Ponta%20Delgada');
    expect(res.status).toBe(200);
    expect(openMeteo.procurarCidades).toHaveBeenCalledWith('Ponta Delgada');
    expect(openMeteo.previsao).toHaveBeenCalledWith(37.74, -25.68);
  });

  it('cidade que não existe: 422 SEM_LOCALIZACAO', async () => {
    const { pedir, openMeteo } = montar();
    openMeteo.procurarCidades.mockResolvedValueOnce([]);
    const res = await pedir('get', '/forecast?cidade=Xyzzy');
    expect(res.status).toBe(422);
    expect(res.body).toEqual({ codigo: 'SEM_LOCALIZACAO', mensagem: 'Cidade não encontrada.' });
  });

  it.each([
    ['sem nada', '', 'Sem localização.'],
    ['cidade vazia', '?cidade=%20', 'Sem localização.'],
    ['só latitude', '?latitude=37.7', 'Faltam a latitude ou a longitude.'],
    ['só longitude', '?longitude=-25.6', 'Faltam a latitude ou a longitude.'],
  ])('%s: 422 SEM_LOCALIZACAO', async (_caso, query, mensagem) => {
    const res = await montar().pedir('get', `/forecast${query}`);
    expect(res.status).toBe(422);
    expect(res.body).toEqual({ codigo: 'SEM_LOCALIZACAO', mensagem });
  });

  it.each([
    ['?latitude=91&longitude=0', ['latitude']],
    ['?latitude=0&longitude=-181', ['longitude']],
    ['?latitude=abc&longitude=%20', ['latitude', 'longitude']],
    ['?latitude=1&longitude=2&longitude=3', ['longitude']], // repetido: não é um número
  ])('%s: 422 VALIDACAO nos campos certos', async (query, campos) => {
    const res = await montar().pedir('get', `/forecast${query}`);
    expect(res.status).toBe(422);
    expect(res.body.codigo).toBe('VALIDACAO');
    expect(res.body.campos.map((c) => c.campo)).toEqual(campos);
  });

  it('Open-Meteo em baixo: 503 METEO_INDISPONIVEL no formato Erro', async () => {
    const { pedir, openMeteo } = montar();
    openMeteo.previsao.mockRejectedValueOnce(meteoIndisponivel());
    const res = await pedir('get', '/forecast?latitude=1&longitude=1');
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ codigo: 'METEO_INDISPONIVEL', mensagem: 'Open-Meteo indisponível.' });
  });
});

describe('GET /geocoding (SUG-04, só cidades com alertas)', () => {
  it('200 com as cidades cobertas, sem chamar o Open-Meteo', async () => {
    const { pedir, openMeteo } = montar();
    const res = await pedir('get', '/geocoding?q=ponta');
    expect(res.status).toBe(200);
    expect(res.body).toEqual([{ cidade: 'Ponta Delgada', pais: 'Portugal', latitude: 37.74, longitude: -25.67 }]);
    expect(openMeteo.procurarCidades).not.toHaveBeenCalled();
  });

  it('cidade sem alertas: 200 com a lista vazia', async () => {
    const res = await montar().pedir('get', '/geocoding?q=Lisboa');
    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });

  it.each(['', '?q=P', '?q=%20P%20'])('%s: 422 PESQUISA_CURTA', async (query) => {
    const res = await montar().pedir('get', `/geocoding${query}`);
    expect(res.status).toBe(422);
    expect(res.body).toEqual({ codigo: 'PESQUISA_CURTA', mensagem: 'Pesquisa com menos de 2 letras.' });
  });
});

describe('GET /locations/nearest (SUG-05, só cidades com alertas)', () => {
  it('GPS em Ponta Delgada (37.75,-25.66): 200 com a cidade e as coordenadas do local do alerta', async () => {
    const res = await montar().pedir('get', '/locations/nearest?latitude=37.75&longitude=-25.66');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ cidade: 'Ponta Delgada', pais: 'Portugal', latitude: 37.74, longitude: -25.67 });
  });

  it('a mais de 30 km (Porto): 404 NAO_ENCONTRADO', async () => {
    const res = await montar().pedir('get', '/locations/nearest?latitude=41.15&longitude=-8.61');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ codigo: 'NAO_ENCONTRADO', mensagem: 'Não há alertas meteorológicos a menos de 30 km.' });
  });

  it('sem coordenadas: 422 VALIDACAO com os dois campos', async () => {
    const res = await montar().pedir('get', '/locations/nearest');
    expect(res.status).toBe(422);
    expect(res.body.codigo).toBe('VALIDACAO');
    expect(res.body.campos).toEqual([
      { campo: 'latitude', erro: 'obrigatória' },
      { campo: 'longitude', erro: 'obrigatória' },
    ]);
  });

  it('coordenadas fora do intervalo: 422 VALIDACAO', async () => {
    const res = await montar().pedir('get', '/locations/nearest?latitude=91&longitude=abc');
    expect(res.status).toBe(422);
    expect(res.body.campos.map((c) => c.campo)).toEqual(['latitude', 'longitude']);
  });
});

describe('POST /jobs/refresh-forecasts', () => {
  it('202 com os locais consultados e os alterados', async () => {
    const { pedir } = montar();
    await pedir('get', '/forecast?latitude=37.74&longitude=-25.68'); // passa a ser seguido
    const res = await pedir('post', '/jobs/refresh-forecasts');
    expect(res.status).toBe(202);
    expect(res.body).toEqual({ locais: 1, alterados: 1 });
  });

  it('Open-Meteo em baixo em todos os locais: 503', async () => {
    const { pedir, openMeteo } = montar();
    await pedir('get', '/forecast?latitude=37.74&longitude=-25.68');
    openMeteo.previsao.mockRejectedValue(meteoIndisponivel());
    const res = await pedir('post', '/jobs/refresh-forecasts');
    expect(res.status).toBe(503);
    expect(res.body.codigo).toBe('METEO_INDISPONIVEL');
  });
});

describe('eventos: user.location.updated', () => {
  const montarTratamento = () => {
    const meteorologia = { seguirLocal: vi.fn(async () => {}) };
    return { meteorologia, tratar: criarTratamentoEventos({ meteorologia, logger }) };
  };

  it('passa a seguir o local do evento', async () => {
    const { meteorologia, tratar } = montarTratamento();
    await tratar({ type: 'user.location.updated', data: { localizacaoAtiva: true, latitude: 38.72, longitude: -9.14 } });
    expect(meteorologia.seguirLocal).toHaveBeenCalledWith(38.72, -9.14);
  });

  it.each([
    ['outro tipo de evento', { type: 'user.deleted', data: {} }],
    ['sem coordenadas', { type: 'user.location.updated', eventId: 'e-1', data: { cidade: 'Lisboa' } }],
    ['coordenadas fora do intervalo', { type: 'user.location.updated', data: { latitude: 100, longitude: 0 } }],
    ['sem data', { type: 'user.location.updated' }],
  ])('%s: ignora sem lançar (não adianta repetir)', async (_caso, envelope) => {
    const { meteorologia, tratar } = montarTratamento();
    await expect(tratar(envelope)).resolves.toBeUndefined();
    expect(meteorologia.seguirLocal).not.toHaveBeenCalled();
  });

  it('cidade guardada sem coordenadas (SUG-05, caso válido): não segue e não deixa aviso; coordenadas inválidas avisam', async () => {
    const log = { warn: vi.fn(), debug: vi.fn() };
    const meteorologia = { seguirLocal: vi.fn(async () => {}) };
    const tratar = criarTratamentoEventos({ meteorologia, logger: log });
    await tratar({ type: 'user.location.updated', data: { localizacaoAtiva: false, cidade: 'Lisboa', latitude: null, longitude: null } });
    expect(log.warn).not.toHaveBeenCalled();
    await tratar({ type: 'user.location.updated', data: { latitude: 100, longitude: 0 } });
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(meteorologia.seguirLocal).not.toHaveBeenCalled();
  });

  it('se o Redis falhar, lança (o RabbitMQ volta a entregar)', async () => {
    const { meteorologia, tratar } = montarTratamento();
    meteorologia.seguirLocal.mockRejectedValueOnce(new Error('Redis em baixo'));
    await expect(tratar({ type: 'user.location.updated', data: { latitude: 1, longitude: 1 } })).rejects.toThrow();
  });
});

describe('Weather SAPI: config', () => {
  const base = {
    INTERNAL_API_KEY: 'chave',
    REDIS_URL: 'redis://:segredo@redis:6379/0',
    RABBITMQ_URL: 'amqp://garms:segredo@rabbitmq:5672/garms',
  };

  it('valores por omissão: porta 3003, info e o Open-Meteo público', () => {
    expect(lerConfig(base)).toEqual({
      porta: 3003,
      nivelLog: 'info',
      chaveInterna: 'chave',
      redisUrl: base.REDIS_URL,
      rabbitmqUrl: base.RABBITMQ_URL,
      openMeteo: {
        urlPrevisao: 'https://api.open-meteo.com/v1/forecast',
        urlGeocoding: 'https://geocoding-api.open-meteo.com/v1/search',
      },
      locaisTomorrow: new Map(),
      entradasTomorrow: [],
    });
  });

  it('TOMORROW_LOCAIS com nome: o mesmo local serve os alertas e as cidades para escolher', () => {
    const config = lerConfig({ ...base, TOMORROW_LOCAIS: TOMORROW_LOCAIS });
    expect(config.locaisTomorrow).toEqual(new Map([['garms-ponta-delgada', '37.74,-25.67']]));
    expect(config.entradasTomorrow).toEqual([
      {
        id: 'garms-ponta-delgada',
        locationKey: '37.74,-25.67',
        latitude: 37.74,
        longitude: -25.67,
        cidade: 'Ponta Delgada',
        pais: 'Portugal',
      },
    ]);
  });

  it('aceita PORT, LOG_LEVEL e os endereços completos do Open-Meteo', () => {
    const config = lerConfig({
      ...base,
      PORT: '4003',
      LOG_LEVEL: 'debug',
      OPEN_METEO_FORECAST_URL: 'http://simulador:8080/v1/forecast',
      OPEN_METEO_GEOCODING_URL: 'http://simulador:8080/geo/search',
    });
    expect(config).toMatchObject({
      porta: 4003,
      nivelLog: 'debug',
      openMeteo: { urlPrevisao: 'http://simulador:8080/v1/forecast', urlGeocoding: 'http://simulador:8080/geo/search' },
    });
  });

  it.each([
    [{ INTERNAL_API_KEY: '' }, /INTERNAL_API_KEY/],
    [{ REDIS_URL: undefined }, /REDIS_URL/],
    [{ RABBITMQ_URL: undefined }, /RABBITMQ_URL/],
    [{ LOG_LEVEL: 'tudo' }, /LOG_LEVEL inválido/],
    [{ PORT: '70000' }, /PORT inválido/],
    [{ REDIS_URL: 'localhost:6379' }, /REDIS_URL inválido/],
    [{ RABBITMQ_URL: 'rabbitmq:5672' }, /RABBITMQ_URL inválido/],
    [{ OPEN_METEO_FORECAST_URL: 'ftp://x' }, /OPEN_METEO_FORECAST_URL inválido/],
    [{ TOMORROW_LOCAIS: 'garms-ponta-delgada' }, /TOMORROW_LOCAIS inválido/],
  ])('%j → erro claro no arranque', (alteracao, erro) => {
    expect(() => lerConfig({ ...base, ...alteracao })).toThrow(erro);
  });
});

describe('POST /alerts (SUG-07)', () => {
  const corpo = (tipo = 'START', locais = [{ id: 'garms-ponta-delgada' }]) => ({
    data: {
      alert: { id: 'garms-simulador-chuva-forte', name: 'Chuva forte (simulado)' },
      locations: locais,
      notification: { type: tipo, title: 'Chuva forte', description: 'Chuva forte prevista.' },
      event: { startTime: '2026-12-09T10:00:00.000Z' },
    },
  });

  it('202 aceite e publica weather.alert', async () => {
    const { pedir, eventos } = montar();
    const res = await pedir('post', '/alerts').send(corpo());
    expect(res.status).toBe(202);
    expect(res.body).toEqual({ alertId: 'garms-simulador-chuva-forte', estado: 'aceite' });
    expect(eventos.publicar).toHaveBeenCalledWith('weather.alert', expect.objectContaining({ idUtilizador: null }));
  });

  it('o mesmo pedido outra vez: 202 repetido_ignorado', async () => {
    const { pedir, eventos } = montar();
    await pedir('post', '/alerts').send(corpo());
    const res = await pedir('post', '/alerts').send(corpo());
    expect(res.body).toEqual({ alertId: 'garms-simulador-chuva-forte', estado: 'repetido_ignorado' });
    expect(eventos.publicar).toHaveBeenCalledTimes(1);
  });

  it('local desconhecido: 202 local_desconhecido, sem evento', async () => {
    const { pedir, eventos } = montar();
    const res = await pedir('post', '/alerts').send(corpo('START', [{ id: 'outro' }]));
    expect(res.status).toBe(202);
    expect(res.body.estado).toBe('local_desconhecido');
    expect(eventos.publicar).not.toHaveBeenCalled();
  });

  it('corpo sem o essencial: 422 VALIDACAO com os campos', async () => {
    const res = await montar().pedir('post', '/alerts').send({ data: {} });
    expect(res.status).toBe(422);
    expect(res.body.codigo).toBe('VALIDACAO');
    expect(res.body.campos.map((c) => c.campo)).toEqual(['data.alert.id', 'data.notification.type', 'data.locations']);
  });

  it('sem X-Internal-Api-Key: 401 (regra 1)', async () => {
    const res = await request(montar().app).post('/api/v1/alerts').send(corpo());
    expect(res.status).toBe(401);
  });
});

describe('GET /alerts/active (SUG-06)', () => {
  const corpo = (tipo) => ({
    data: {
      alert: { id: 'garms-simulador-chuva-forte', name: 'Chuva forte (simulado)' },
      locations: [{ id: 'garms-ponta-delgada' }],
      notification: { type: tipo, title: 'Chuva forte', description: 'Chuva forte prevista.' },
      event: { startTime: '2026-12-09T10:00:00.000Z' },
    },
  });

  it('200 com os alertas ativos do local, e [] depois do END', async () => {
    const { pedir } = montar();
    expect((await pedir('get', '/alerts/active?latitude=37.74&longitude=-25.67')).body).toEqual([]);

    await pedir('post', '/alerts').send(corpo('START'));
    const res = await pedir('get', '/alerts/active?latitude=37.74&longitude=-25.67');
    expect(res.status).toBe(200);
    expect(res.body).toEqual([
      {
        alertId: 'garms-simulador-chuva-forte',
        fase: 'START',
        titulo: 'Chuva forte',
        descricao: 'Chuva forte prevista.',
        inicio: '2026-12-09T10:00:00.000Z',
        fim: null,
      },
    ]);

    await pedir('post', '/alerts').send(corpo('END'));
    expect((await pedir('get', '/alerts/active?latitude=37.74&longitude=-25.67')).body).toEqual([]);
  });

  it('422 VALIDACAO sem coordenadas ou fora do intervalo', async () => {
    const { pedir } = montar();
    const res = await pedir('get', '/alerts/active?latitude=91');
    expect(res.status).toBe(422);
    expect(res.body.codigo).toBe('VALIDACAO');
    expect(res.body.campos.map((c) => c.campo)).toEqual(['latitude', 'longitude']);
  });

  it('503 SERVICO_INDISPONIVEL se o Redis falhar', async () => {
    const { pedir, redis } = montar();
    redis.falhar = true;
    const res = await pedir('get', '/alerts/active?latitude=37.74&longitude=-25.67');
    expect(res.status).toBe(503);
    expect(res.body.codigo).toBe('SERVICO_INDISPONIVEL');
  });

  it('401 sem a chave interna', async () => {
    const res = await request(montar().app).get('/api/v1/alerts/active?latitude=37.74&longitude=-25.67');
    expect(res.status).toBe(401);
  });
});

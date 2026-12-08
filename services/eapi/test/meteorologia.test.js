// SCRUM-126: GET /weather (SUG-03) e GET /locations (SUG-04) pela app inteira (supertest), com a Weather
// SAPI e a Account PAPI falsas. Decisão «Localização guardada no Try again e cidade com coordenadas»:
// sem parâmetros, o /weather usa a localização guardada (a app não conhece as coordenadas, NFR-05).
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { ErroApi, criarLogger, servicoIndisponivel } from '@garms/common';
import { criarApp } from '../src/app.js';
import { rotasMeteorologia } from '../src/rotas/meteorologia.js';

const PREVISAO = { temperatura: 17.5, estado: 'chuva', min: 14, max: 19, chuva: 70, atualizadoEm: '2026-12-08T08:00:00Z' };
const CIDADE = { cidade: 'Ponta Delgada', pais: 'Portugal', latitude: 37.74, longitude: -25.67 };
const PREFS = { estilos: [], localizacaoAtiva: true, cidade: null, latitude: 37.74, longitude: -25.67, notificacoesAtivas: false };

const falha = (erro) =>
  vi.fn(async () => {
    throw erro;
  });
const meteoEmBaixo = () => new ErroApi(503, 'METEO_INDISPONIVEL', 'Serviço meteorológico indisponível.');

function montar({ weatherSapi: w = {}, accountPapi: a = {} } = {}) {
  const weatherSapi = {
    obterPrevisao: vi.fn(async () => PREVISAO),
    procurarCidades: vi.fn(async () => [CIDADE]),
    ...w,
  };
  const accountPapi = { obterPreferencias: vi.fn(async () => PREFS), ...a };
  const cache = { apagar: vi.fn(async () => {}) };
  const autenticado = (req, _res, next) => {
    req.auth = { payload: { sub: 'auth0|teste1' } };
    req.idUtilizador = 7;
    next();
  };
  const logger = criarLogger({ servico: 'eapi', nivel: 'silent' });
  const app = criarApp({
    logger,
    autenticar: [autenticado],
    rotas: [rotasMeteorologia({ weatherSapi, accountPapi, cache })],
  });
  return { app, weatherSapi, accountPapi, cache };
}

describe('GET /api/v1/weather (SUG-03)', () => {
  it('com latitude e longitude: pede a previsão para esse sítio, sem ler as preferências', async () => {
    const { app, weatherSapi, accountPapi } = montar();
    const res = await request(app).get('/api/v1/weather?latitude=38.72&longitude=-9.14');
    expect(res.status).toBe(200);
    expect(res.body).toEqual(PREVISAO);
    expect(weatherSapi.obterPrevisao).toHaveBeenCalledWith({ latitude: '38.72', longitude: '-9.14', cidade: undefined });
    expect(accountPapi.obterPreferencias).not.toHaveBeenCalled();
  });

  it('parâmetros vazios (?latitude=&longitude=) contam como ausentes: usa a localização guardada', async () => {
    const { app, weatherSapi } = montar();
    await request(app).get('/api/v1/weather?latitude=&longitude=');
    expect(weatherSapi.obterPrevisao).toHaveBeenCalledWith({ latitude: 37.74, longitude: -25.67 });
  });

  it('com a cidade: pede a previsão para a cidade', async () => {
    const { app, weatherSapi } = montar();
    await request(app).get('/api/v1/weather?cidade=Lisboa');
    expect(weatherSapi.obterPrevisao).toHaveBeenCalledWith({ latitude: undefined, longitude: undefined, cidade: 'Lisboa' });
  });

  it('sem parâmetros: usa as coordenadas guardadas do utilizador autenticado', async () => {
    const { app, weatherSapi, accountPapi } = montar();
    const res = await request(app).get('/api/v1/weather');
    expect(res.status).toBe(200);
    expect(accountPapi.obterPreferencias).toHaveBeenCalledWith(7);
    expect(weatherSapi.obterPrevisao).toHaveBeenCalledWith({ latitude: 37.74, longitude: -25.67 });
  });

  it('sem parâmetros e só com a cidade guardada: usa a cidade', async () => {
    const prefs = { ...PREFS, localizacaoAtiva: false, cidade: 'Porto', latitude: null, longitude: null };
    const { app, weatherSapi } = montar({ accountPapi: { obterPreferencias: vi.fn(async () => prefs) } });
    await request(app).get('/api/v1/weather');
    expect(weatherSapi.obterPrevisao).toHaveBeenCalledWith({ cidade: 'Porto' });
  });

  it('sem parâmetros e sem nada guardado: 422 SEM_LOCALIZACAO, sem chamar a Weather SAPI', async () => {
    const prefs = { ...PREFS, localizacaoAtiva: false, latitude: null, longitude: null };
    const { app, weatherSapi } = montar({ accountPapi: { obterPreferencias: vi.fn(async () => prefs) } });
    const res = await request(app).get('/api/v1/weather');
    expect(res.status).toBe(422);
    expect(res.body.codigo).toBe('SEM_LOCALIZACAO');
    expect(weatherSapi.obterPrevisao).not.toHaveBeenCalled();
  });

  it('sem parâmetros e a conta já não existe: limpa a cache e responde 401', async () => {
    const { app, cache } = montar({ accountPapi: { obterPreferencias: vi.fn(async () => null) } });
    const res = await request(app).get('/api/v1/weather');
    expect(res.status).toBe(401);
    expect(cache.apagar).toHaveBeenCalledWith('auth0|teste1');
  });

  it('sem parâmetros e a Account PAPI em baixo: 503', async () => {
    const { app } = montar({ accountPapi: { obterPreferencias: falha(servicoIndisponivel()) } });
    expect((await request(app).get('/api/v1/weather')).status).toBe(503);
  });

  it('422 da Weather SAPI (ex.: cidade não encontrada) passa para a app', async () => {
    const erro = new ErroApi(422, 'SEM_LOCALIZACAO', 'Cidade não encontrada.');
    const { app } = montar({ weatherSapi: { obterPrevisao: falha(erro) } });
    const res = await request(app).get('/api/v1/weather?cidade=Xyzzy');
    expect(res.status).toBe(422);
    expect(res.body).toEqual({ codigo: 'SEM_LOCALIZACAO', mensagem: 'Cidade não encontrada.' });
  });

  it('503 METEO_INDISPONIVEL se a Weather SAPI falhar', async () => {
    const { app } = montar({ weatherSapi: { obterPrevisao: falha(meteoEmBaixo()) } });
    const res = await request(app).get('/api/v1/weather?cidade=Lisboa');
    expect(res.status).toBe(503);
    expect(res.body.codigo).toBe('METEO_INDISPONIVEL');
  });
});

describe('GET /api/v1/locations (SUG-04)', () => {
  it('200 com as cidades encontradas', async () => {
    const { app, weatherSapi } = montar();
    const res = await request(app).get('/api/v1/locations?q=Ponta');
    expect(res.status).toBe(200);
    expect(res.body).toEqual([CIDADE]);
    expect(weatherSapi.procurarCidades).toHaveBeenCalledWith('Ponta');
  });

  it('sem q: segue vazio e a Weather SAPI responde 422 PESQUISA_CURTA', async () => {
    const erro = new ErroApi(422, 'PESQUISA_CURTA', 'Pesquisa com menos de 2 letras.');
    const { app, weatherSapi } = montar({ weatherSapi: { procurarCidades: falha(erro) } });
    const res = await request(app).get('/api/v1/locations');
    expect(res.status).toBe(422);
    expect(res.body.codigo).toBe('PESQUISA_CURTA');
    expect(weatherSapi.procurarCidades).toHaveBeenCalledWith('');
  });

  it('503 METEO_INDISPONIVEL se a Weather SAPI falhar', async () => {
    const { app } = montar({ weatherSapi: { procurarCidades: falha(meteoEmBaixo()) } });
    expect((await request(app).get('/api/v1/locations?q=Ponta')).status).toBe(503);
  });
});

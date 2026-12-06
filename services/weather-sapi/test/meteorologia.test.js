import { describe, expect, it } from 'vitest';
import { criarLogger } from '@garms/common';
import { CHAVE_SEGUIDOS, SETE_DIAS_S, TTL_PREVISAO_S, criarServicoMeteorologia, mudouRelevante } from '../src/meteorologia.js';
import { PREVISAO, eventosFalsos, openMeteoFalso, redisFalso } from './falsos.js';

const logger = criarLogger({ servico: 'weather-sapi', nivel: 'silent' });
const AGORA = Date.parse('2026-12-06T10:00:00Z');

function montar({ previsao, agora = () => AGORA } = {}) {
  const redis = redisFalso();
  const openMeteo = openMeteoFalso(previsao);
  const eventos = eventosFalsos();
  const servico = criarServicoMeteorologia({ openMeteo, redis, eventos, logger, agora });
  return { redis, openMeteo, eventos, servico };
}

describe('mudouRelevante (decisão «Mudança relevante da previsão»)', () => {
  const base = { ...PREVISAO };
  it.each([
    ['sem previsão anterior', null, base, true],
    ['igual', base, { ...base }, false],
    ['só a temperatura atual e a hora', base, { ...base, temperatura: 25, atualizadoEm: 'x' }, false],
    ['mín. 14 → 14,4 (mesmo grau)', base, { ...base, min: 14.4 }, false],
    ['mín. 14 → 14,6 (outro grau)', base, { ...base, min: 14.6 }, true],
    ['máx. 19 → 20', base, { ...base, max: 20 }, true],
    ['chuva 70 → 79 % (mesmo degrau)', base, { ...base, chuva: 79 }, false],
    ['chuva 70 → 69 % (outro degrau)', base, { ...base, chuva: 69 }, true],
    ['estado chuva → nublado', base, { ...base, estado: 'nublado' }, true],
  ])('%s → %s', (_caso, anterior, atual, esperado) => {
    expect(mudouRelevante(anterior, atual)).toBe(esperado);
  });
});

describe('previsão (GET /forecast)', () => {
  it('sem cache: pede ao Open-Meteo com as coordenadas arredondadas, guarda 30 min e segue o local', async () => {
    const { redis, openMeteo, servico } = montar();
    expect(await servico.previsao(37.7412, -25.6756)).toEqual(PREVISAO);

    expect(openMeteo.previsao).toHaveBeenCalledWith(37.74, -25.68);
    expect(JSON.parse(redis.valores.get('meteo:previsao:37.74,-25.68'))).toEqual(PREVISAO);
    expect(redis.ttls.get('meteo:previsao:37.74,-25.68')).toBe(TTL_PREVISAO_S);
    expect(redis.conjuntos.get(CHAVE_SEGUIDOS).get('37.74,-25.68')).toBe(AGORA);
    expect(redis.ttls.get(CHAVE_SEGUIDOS)).toBe(SETE_DIAS_S);
  });

  it('com cache: responde dela, sem chamar o Open-Meteo (mesma zona, coordenadas um pouco diferentes)', async () => {
    const { openMeteo, servico } = montar();
    await servico.previsao(37.7412, -25.6756);
    await servico.previsao(37.7449, -25.6801);
    expect(openMeteo.previsao).toHaveBeenCalledTimes(1);
  });

  it('com o Redis em baixo: continua, vai ao Open-Meteo e responde (decisão «sem cache se o Redis falhar»)', async () => {
    const { redis, openMeteo, servico } = montar();
    redis.falhar = true;
    expect(await servico.previsao(37.74, -25.68)).toEqual(PREVISAO);
    expect(await servico.previsao(37.74, -25.68)).toEqual(PREVISAO);
    expect(openMeteo.previsao).toHaveBeenCalledTimes(2);
  });

  it('se o Open-Meteo falhar, o erro passa (503) e nada fica na cache', async () => {
    const { redis, openMeteo, servico } = montar();
    openMeteo.previsao.mockRejectedValueOnce(Object.assign(new Error('x'), { codigo: 'METEO_INDISPONIVEL' }));
    await expect(servico.previsao(1, 1)).rejects.toMatchObject({ codigo: 'METEO_INDISPONIVEL' });
    expect(redis.valores.has('meteo:previsao:1.00,1.00')).toBe(false);
  });
});

describe('locais seguidos e geocoding', () => {
  it('seguirLocal regista o local; lança se o Redis falhar (o RabbitMQ volta a entregar o evento)', async () => {
    const { redis, servico } = montar();
    await servico.seguirLocal(38.72, -9.14);
    expect(redis.conjuntos.get(CHAVE_SEGUIDOS).has('38.72,-9.14')).toBe(true);
    redis.falhar = true;
    await expect(servico.seguirLocal(38.72, -9.14)).rejects.toThrow();
  });

  it('procurarCidades vai ao Open-Meteo', async () => {
    const { openMeteo, servico } = montar();
    expect(await servico.procurarCidades('Ponta')).toHaveLength(1);
    expect(openMeteo.procurarCidades).toHaveBeenCalledWith('Ponta');
  });
});

describe('atualizarSeguidos (POST /jobs/refresh-forecasts)', () => {
  it('na primeira volta publica weather.updated por local, com locationKey e a previsão, e idUtilizador null', async () => {
    const { eventos, servico } = montar();
    await servico.seguirLocal(37.74, -25.68);
    await servico.seguirLocal(38.72, -9.14);

    expect(await servico.atualizarSeguidos()).toEqual({ locais: 2, alterados: 2 });
    expect(eventos.publicar).toHaveBeenCalledWith('weather.updated', {
      idUtilizador: null,
      data: { locationKey: '37.74,-25.68', ...PREVISAO },
    });
  });

  it('sem mudança relevante não publica; com mudança publica', async () => {
    const { openMeteo, eventos, servico } = montar();
    await servico.seguirLocal(37.74, -25.68);
    await servico.atualizarSeguidos();

    openMeteo.previsao.mockResolvedValueOnce({ ...PREVISAO, temperatura: 18.2, min: 14.3 });
    expect(await servico.atualizarSeguidos()).toEqual({ locais: 1, alterados: 0 });

    openMeteo.previsao.mockResolvedValueOnce({ ...PREVISAO, estado: 'nublado' });
    expect(await servico.atualizarSeguidos()).toEqual({ locais: 1, alterados: 1 });
    expect(eventos.publicar).toHaveBeenCalledTimes(2);
  });

  it('atualiza a cache de cada local (o GET /forecast seguinte já não vai ao Open-Meteo)', async () => {
    const { openMeteo, servico } = montar();
    await servico.seguirLocal(37.74, -25.68);
    await servico.atualizarSeguidos();
    await servico.previsao(37.74, -25.68);
    expect(openMeteo.previsao).toHaveBeenCalledTimes(1);
  });

  it('esquece os locais sem pedidos há mais de 7 dias', async () => {
    let agora = AGORA;
    const { openMeteo, servico } = montar({ agora: () => agora });
    await servico.seguirLocal(37.74, -25.68);
    agora += SETE_DIAS_S * 1000 + 1;
    expect(await servico.atualizarSeguidos()).toEqual({ locais: 0, alterados: 0 });
    expect(openMeteo.previsao).not.toHaveBeenCalled();
  });

  it('se o RabbitMQ falhar, não conta nem guarda como publicada (volta a tentar na próxima)', async () => {
    const { eventos, servico } = montar();
    await servico.seguirLocal(37.74, -25.68);
    eventos.publicar.mockRejectedValueOnce(new Error('sem ligação ao RabbitMQ'));
    expect(await servico.atualizarSeguidos()).toEqual({ locais: 1, alterados: 0 });
    expect(await servico.atualizarSeguidos()).toEqual({ locais: 1, alterados: 1 });
  });

  it('se o Open-Meteo falhar só em alguns locais, atualiza os outros', async () => {
    const { openMeteo, servico } = montar();
    await servico.seguirLocal(37.74, -25.68);
    await servico.seguirLocal(38.72, -9.14);
    openMeteo.previsao.mockRejectedValueOnce(new Error('503'));
    expect(await servico.atualizarSeguidos()).toEqual({ locais: 2, alterados: 1 });
  });

  it('se o Open-Meteo falhar em todos, lança 503 METEO_INDISPONIVEL', async () => {
    const { openMeteo, servico } = montar();
    await servico.seguirLocal(37.74, -25.68);
    openMeteo.previsao.mockRejectedValue(new Error('503'));
    await expect(servico.atualizarSeguidos()).rejects.toMatchObject({ estado: 503, codigo: 'METEO_INDISPONIVEL' });
  });

  it('sem locais seguidos (ou com o Redis em baixo) responde 0 e 0', async () => {
    const { redis, servico } = montar();
    expect(await servico.atualizarSeguidos()).toEqual({ locais: 0, alterados: 0 });
    redis.falhar = true;
    expect(await servico.atualizarSeguidos()).toEqual({ locais: 0, alterados: 0 });
  });

  it('ignora uma chave inválida no conjunto, sem rebentar', async () => {
    const { redis, openMeteo, servico } = montar();
    await redis.zAdd(CHAVE_SEGUIDOS, { score: AGORA, value: 'lixo' });
    expect(await servico.atualizarSeguidos()).toEqual({ locais: 1, alterados: 0 });
    expect(openMeteo.previsao).not.toHaveBeenCalled();
  });
});

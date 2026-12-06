import { describe, expect, it, vi } from 'vitest';
import { criarLogger } from '@garms/common';
import { criarClienteOpenMeteo } from '../src/openMeteo.js';

const logger = criarLogger({ servico: 'weather-sapi', nivel: 'silent' });

// Resposta real do Open-Meteo (encurtada) para Ponta Delgada
const RESPOSTA_PREVISAO = {
  latitude: 37.75,
  longitude: -25.6875,
  current: { time: '2026-12-06T09:00', temperature_2m: 17.46, weather_code: 61 },
  daily: {
    time: ['2026-12-06'],
    temperature_2m_max: [19.04],
    temperature_2m_min: [13.96],
    precipitation_probability_max: [70],
  },
};

const respostaJson = (corpo, status = 200) => ({ ok: status < 400, status, json: async () => corpo });

function cliente(fetch) {
  return criarClienteOpenMeteo({
    urlPrevisao: 'https://previsao.teste/v1/forecast',
    urlGeocoding: 'https://geo.teste/v1/search',
    fetch,
    logger,
  });
}

describe('Open-Meteo: previsão', () => {
  it('pede a previsão de hoje no fuso do local e devolve o formato Meteorologia', async () => {
    const fetch = vi.fn(async () => respostaJson(RESPOSTA_PREVISAO));
    const meteo = await cliente(fetch).previsao(37.74, -25.68);

    expect(meteo).toEqual({
      temperatura: 17.5,
      estado: 'chuva',
      min: 14,
      max: 19,
      chuva: 70,
      atualizadoEm: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T.*Z$/),
    });
    const url = new URL(fetch.mock.calls[0][0]);
    expect(url.origin + url.pathname).toBe('https://previsao.teste/v1/forecast');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      latitude: '37.74',
      longitude: '-25.68',
      current: 'temperature_2m,weather_code',
      daily: 'temperature_2m_max,temperature_2m_min,precipitation_probability_max',
      timezone: 'auto',
      forecast_days: '1',
    });
    expect(fetch.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal); // tempo limite
  });

  it('probabilidade de chuva a null conta como 0 %; fora de 0–100 é limitada', async () => {
    const semChuva = structuredClone(RESPOSTA_PREVISAO);
    semChuva.daily.precipitation_probability_max = [null];
    expect((await cliente(async () => respostaJson(semChuva)).previsao(1, 1)).chuva).toBe(0);

    const estranha = structuredClone(RESPOSTA_PREVISAO);
    estranha.daily.precipitation_probability_max = [130];
    expect((await cliente(async () => respostaJson(estranha)).previsao(1, 1)).chuva).toBe(100);
  });

  it('um código WMO desconhecido conta como nublado', async () => {
    const desconhecido = structuredClone(RESPOSTA_PREVISAO);
    desconhecido.current.weather_code = 42;
    expect((await cliente(async () => respostaJson(desconhecido)).previsao(1, 1)).estado).toBe('nublado');
  });

  it.each([
    ['sem resposta (rede ou tempo limite)', async () => Promise.reject(new Error('timeout'))],
    ['HTTP 500', async () => respostaJson({}, 500)],
    ['HTTP 429 (limite diário)', async () => respostaJson({ reason: 'limit' }, 429)],
    ['resposta que não é JSON', async () => ({ ok: true, status: 200, json: async () => JSON.parse('<html>') })],
    ['sem os campos esperados', async () => respostaJson({ current: {} })],
  ])('%s → 503 METEO_INDISPONIVEL', async (_caso, fetch) => {
    await expect(cliente(fetch).previsao(1, 1)).rejects.toMatchObject({
      estado: 503,
      codigo: 'METEO_INDISPONIVEL',
      message: 'Open-Meteo indisponível.',
    });
  });
});

describe('Open-Meteo: geocoding', () => {
  it('procura em português e devolve o formato Cidade', async () => {
    const fetch = vi.fn(async () =>
      respostaJson({
        results: [
          { name: 'Ponta Delgada', country: 'Portugal', latitude: 37.73952, longitude: -25.66874 },
          { name: 'Ponta do Sol', latitude: 32.68, longitude: -17.1 }, // sem país
          { name: 'Sem coordenadas' },
        ],
      }),
    );
    const cidades = await cliente(fetch).procurarCidades('Ponta');

    expect(cidades).toEqual([
      { cidade: 'Ponta Delgada', pais: 'Portugal', latitude: 37.73952, longitude: -25.66874 },
      { cidade: 'Ponta do Sol', pais: '', latitude: 32.68, longitude: -17.1 },
    ]);
    const url = new URL(fetch.mock.calls[0][0]);
    expect(url.origin + url.pathname).toBe('https://geo.teste/v1/search');
    expect(Object.fromEntries(url.searchParams)).toEqual({ name: 'Ponta', count: '10', language: 'pt', format: 'json' });
  });

  it('sem resultados (o Open-Meteo não manda "results") devolve lista vazia', async () => {
    expect(await cliente(async () => respostaJson({ generationtime_ms: 0.1 })).procurarCidades('Xyzzy')).toEqual([]);
  });

  it('se o Open-Meteo falhar, 503 METEO_INDISPONIVEL', async () => {
    await expect(cliente(async () => respostaJson({}, 502)).procurarCidades('Ponta')).rejects.toMatchObject({
      codigo: 'METEO_INDISPONIVEL',
    });
  });
});

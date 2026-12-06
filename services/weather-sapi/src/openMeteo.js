// Cliente do Open-Meteo: o único ficheiro que conhece o formato do fornecedor. O resto da Weather SAPI só vê
// os formatos do contrato (Meteorologia e Cidade). Se um dia mudarmos de fornecedor, só muda este ficheiro.
//   Previsão:  GET {urlPrevisao}    ex.: https://api.open-meteo.com/v1/forecast (https://open-meteo.com/en/docs)
//   Geocoding: GET {urlGeocoding}   ex.: https://geocoding-api.open-meteo.com/v1/search
//              (https://open-meteo.com/en/docs/geocoding-api)
// Sem chave de API (gratuito para uso não comercial, até 10 000 pedidos por dia).
// Qualquer falha (rede, tempo limite, resposta inesperada) vira 503 METEO_INDISPONIVEL, como no contrato.
import { ErroApi } from '@garms/common';
import { estadoDoCodigo } from './estados.js';

export const meteoIndisponivel = () => new ErroApi(503, 'METEO_INDISPONIVEL', 'Open-Meteo indisponível.');

const umaCasa = (valor) => Math.round(valor * 10) / 10;

/**
 * @param {{
 *   urlPrevisao: string,
 *   urlGeocoding: string,
 *   timeoutMs?: number,
 *   fetch?: typeof fetch,
 *   logger: import('pino').Logger,
 * }} opcoes fetch: injetado nos testes (Open-Meteo simulado)
 */
export function criarClienteOpenMeteo({ urlPrevisao, urlGeocoding, timeoutMs = 5000, fetch = globalThis.fetch, logger }) {
  async function obterJson(url) {
    let resposta;
    try {
      resposta = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), headers: { Accept: 'application/json' } });
    } catch (erro) {
      logger.warn({ erro: erro.message }, 'Open-Meteo sem resposta');
      throw meteoIndisponivel();
    }
    if (!resposta.ok) {
      logger.warn({ estado: resposta.status }, 'Open-Meteo respondeu com erro');
      throw meteoIndisponivel();
    }
    try {
      return await resposta.json();
    } catch {
      logger.warn('Open-Meteo devolveu uma resposta que não é JSON');
      throw meteoIndisponivel();
    }
  }

  return {
    /**
     * Previsão de hoje para um local, no formato Meteorologia do contrato.
     * @returns {Promise<{ temperatura: number, estado: string, min: number, max: number, chuva: number, atualizadoEm: string }>}
     */
    async previsao(latitude, longitude) {
      const parametros = new URLSearchParams({
        latitude: String(latitude),
        longitude: String(longitude),
        current: 'temperature_2m,weather_code',
        daily: 'temperature_2m_max,temperature_2m_min,precipitation_probability_max',
        timezone: 'auto', // «hoje» é o dia no fuso do local, não em UTC
        forecast_days: '1',
      });
      const dados = await obterJson(`${urlPrevisao}?${parametros}`);

      const temperatura = dados?.current?.temperature_2m;
      const codigo = dados?.current?.weather_code;
      const max = dados?.daily?.temperature_2m_max?.[0];
      const min = dados?.daily?.temperature_2m_min?.[0];
      if (![temperatura, codigo, max, min].every(Number.isFinite)) {
        logger.warn('Open-Meteo devolveu uma previsão sem os campos esperados');
        throw meteoIndisponivel();
      }

      const { estado, conhecido } = estadoDoCodigo(codigo);
      if (!conhecido) logger.warn({ codigo }, 'código de tempo WMO desconhecido: conta como nublado');

      // A probabilidade de chuva pode vir a null (ex.: modelos sem esse dado): conta como 0 %
      const chuva = dados.daily.precipitation_probability_max?.[0];
      return {
        temperatura: umaCasa(temperatura),
        estado,
        min: umaCasa(min),
        max: umaCasa(max),
        chuva: Number.isFinite(chuva) ? Math.min(100, Math.max(0, Math.round(chuva))) : 0,
        atualizadoEm: new Date().toISOString(),
      };
    },

    /**
     * Cidades cujo nome começa por `texto`, no formato Cidade do contrato (até 10, nomes em português).
     * @returns {Promise<{ cidade: string, pais: string, latitude: number, longitude: number }[]>}
     */
    async procurarCidades(texto) {
      const parametros = new URLSearchParams({ name: texto, count: '10', language: 'pt', format: 'json' });
      const dados = await obterJson(`${urlGeocoding}?${parametros}`);
      // Sem resultados, o Open-Meteo não manda o campo «results»
      const resultados = Array.isArray(dados?.results) ? dados.results : [];
      return resultados
        .filter((r) => typeof r.name === 'string' && Number.isFinite(r.latitude) && Number.isFinite(r.longitude))
        .map((r) => ({ cidade: r.name, pais: r.country ?? '', latitude: r.latitude, longitude: r.longitude }));
    },
  };
}

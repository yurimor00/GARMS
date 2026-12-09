// Cliente da Weather SAPI (contracts/weather-sapi.yaml 2.0.2) na Account PAPI: só a cidade com alertas mais
// próxima, antes de gravar a localização (SUG-05, SCRUM-103, decisão «Só cidades com alertas»).
// 200 com uma Cidade → cidade; 404 (fora das zonas com alertas) → null; resto (401, 422, 5xx, resposta
// estranha) → 503 SERVICO_INDISPONIVEL. Um 422 quer dizer um bug nosso: a Account PAPI já validou as coordenadas.
import { criarClienteInterno, respostaInesperada } from '@garms/common';

const SERVICO = 'weather-sapi';

function cidadeValida(corpo) {
  return (
    typeof corpo?.cidade === 'string' &&
    corpo.cidade !== '' &&
    Number.isFinite(corpo.latitude) &&
    Number.isFinite(corpo.longitude)
  );
}

/**
 * @param {{ url: string, chaveInterna: string, timeoutMs?: number, fetch?: typeof fetch }} opcoes
 *   url: WEATHER_SAPI_URL (ex.: http://weather-sapi:3003/api/v1)
 */
export function criarClienteWeatherSapi({ url, chaveInterna, timeoutMs, fetch }) {
  const cliente = criarClienteInterno({ servico: SERVICO, url, chaveInterna, timeoutMs, fetch });

  return {
    /**
     * GET /locations/nearest → { cidade, pais, latitude, longitude } ou null (mais de 30 km de uma cidade com alertas).
     * @param {number} latitude @param {number} longitude
     */
    async cidadeMaisProxima(latitude, longitude) {
      const resposta = await cliente.pedido('GET', '/locations/nearest', { consulta: { latitude, longitude } });
      if (resposta.estado === 200 && cidadeValida(resposta.corpo)) return resposta.corpo;
      if (resposta.estado === 404) return null;
      throw respostaInesperada(SERVICO, 'GET /locations/nearest', resposta);
    },
  };
}

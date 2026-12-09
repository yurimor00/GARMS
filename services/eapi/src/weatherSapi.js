// Cliente da Weather SAPI (contracts/weather-sapi.yaml 2.0.3): GET /forecast (SUG-03) e GET /geocoding
// (SUG-04) são leituras diretas da EAPI a uma SAPI (regra 2: sem regras de negócio). POST /alerts (SUG-07)
// reencaminha o webhook de alertas. Não leva X-User-Id: a previsão e os alertas são de um sítio, não de uma pessoa.
//
// Os 422 do contrato (SEM_LOCALIZACAO, PESQUISA_CURTA, VALIDACAO) são erros de quem usa a app e passam
// tal como vêm. Tudo o resto (503 do Open-Meteo, 401 da chave, sem resposta, corpo estranho) é
// 503 METEO_INDISPONIVEL, o código que a app usa para mostrar o ecrã «Weather unavailable».
import { ErroApi, criarClienteInterno, respostaInesperada } from '@garms/common';

const SERVICO = 'weather-sapi';
const MENSAGEM_INDISPONIVEL = 'Serviço meteorológico indisponível.';

/** Meteorologia com os campos obrigatórios do contrato. */
function previsaoValida(corpo) {
  return (
    ['temperatura', 'min', 'max', 'chuva'].every((c) => typeof corpo?.[c] === 'number') &&
    typeof corpo.estado === 'string' &&
    typeof corpo.atualizadoEm === 'string'
  );
}

const alertaAtivoValido = (a) => typeof a?.alertId === 'string' && typeof a.fase === 'string';

const cidadeValida = (c) =>
  typeof c?.cidade === 'string' && typeof c.pais === 'string' && typeof c.latitude === 'number' && typeof c.longitude === 'number';

/** 503 METEO_INDISPONIVEL, com a causa (para o log) do erro original. */
function meteoIndisponivel(erro) {
  const novo = new ErroApi(503, 'METEO_INDISPONIVEL', MENSAGEM_INDISPONIVEL);
  novo.causa = erro.causa ?? erro.message;
  return novo;
}

/** 422 no formato Erro → passa para a app. */
function erroDaApp(resposta) {
  const { estado, corpo } = resposta;
  if (estado === 422 && typeof corpo?.codigo === 'string' && typeof corpo.mensagem === 'string') {
    return new ErroApi(422, corpo.codigo, corpo.mensagem, Array.isArray(corpo.campos) ? corpo.campos : undefined);
  }
  return null;
}

/**
 * @param {{ url: string, chaveInterna: string, timeoutMs?: number, fetch?: typeof fetch }} opcoes
 *   url: WEATHER_SAPI_URL (ex.: http://weather-sapi:3003/api/v1)
 */
export function criarClienteWeatherSapi({ url, chaveInterna, timeoutMs, fetch }) {
  const cliente = criarClienteInterno({ servico: SERVICO, url, chaveInterna, timeoutMs, fetch });

  /** GET com a consulta dada; devolve o corpo se `valido`, lança 422 da app ou 503 METEO_INDISPONIVEL. */
  async function ler(caminho, consulta, valido) {
    let resposta;
    try {
      resposta = await cliente.pedido('GET', caminho, { consulta });
    } catch (erro) {
      throw meteoIndisponivel(erro);
    }
    if (resposta.estado === 200 && valido(resposta.corpo)) return resposta.corpo;
    throw erroDaApp(resposta) ?? meteoIndisponivel(respostaInesperada(SERVICO, `GET ${caminho}`, resposta));
  }

  return {
    /**
     * SUG-03: previsão para latitude + longitude, ou para a cidade. Os campos sem valor não vão no pedido;
     * quem decide se falta a localização é a Weather SAPI (422 SEM_LOCALIZACAO).
     * @returns {Promise<object>} só os campos do schema Meteorologia
     */
    async obterPrevisao({ latitude, longitude, cidade }) {
      const consulta = Object.fromEntries(
        Object.entries({ latitude, longitude, cidade }).filter(([, v]) => v !== undefined && v !== null),
      );
      const { temperatura, estado, min, max, chuva, atualizadoEm } = await ler('/forecast', consulta, previsaoValida);
      return { temperatura, estado, min, max, chuva, atualizadoEm };
    },

    /** SUG-04: cidades para o ecrã «Choose city»; só os quatro campos do schema Cidade. */
    async procurarCidades(q) {
      const lista = await ler('/geocoding', { q }, (corpo) => Array.isArray(corpo) && corpo.every(cidadeValida));
      return lista.map(({ cidade, pais, latitude, longitude }) => ({ cidade, pais, latitude, longitude }));
    },

    /**
     * SUG-06: alertas ainda ativos no local (GET /alerts/active), para os mandar a quem se liga ao /ws.
     * Decisão «Alertas ativos guardados no Redis». Lança 503 METEO_INDISPONIVEL se a Weather SAPI falhar.
     * @returns {Promise<object[]>} só os campos do AlertaAtivo
     */
    async alertasAtivos(latitude, longitude) {
      const lista = await ler('/alerts/active', { latitude, longitude }, (corpo) => Array.isArray(corpo) && corpo.every(alertaAtivoValido));
      return lista.map(({ alertId, fase, titulo, descricao, inicio, fim }) => ({
        alertId,
        fase,
        titulo: titulo ?? '',
        descricao: descricao ?? null,
        inicio: inicio ?? null,
        fim: fim ?? null,
      }));
    },

    /**
     * SUG-07: reencaminha o corpo do webhook do fornecedor de alertas tal como veio (a Weather SAPI traduz).
     * @param {{ dados: Uint8Array, tipo: string }} bruto
     * @returns {Promise<object>} AlertaAceite; lança se a Weather SAPI não responder 202
     */
    async registarAlerta(bruto) {
      const resposta = await cliente.pedido('POST', '/alerts', { bruto });
      if (resposta.estado === 202) return resposta.corpo;
      throw respostaInesperada(SERVICO, 'POST /alerts', resposta);
    },
  };
}

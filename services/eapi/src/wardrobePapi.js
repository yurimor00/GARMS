// Cliente da Wardrobe PAPI (contracts/wardrobe-papi.yaml 1.0.1). Por agora só o GET /summary (ACC-04):
// os contadores de peças, conjuntos e usos do GET /me.
//
// Tempo limite curto (2 s): os contadores são secundários e o /me não deve esperar por eles. Se a
// Wardrobe PAPI falhar, este cliente lança 503 como os outros; quem decide que o /me continua sem
// contadores (contadores: null) é a rota, não o cliente.
import { criarClienteInterno, respostaInesperada } from '@garms/common';

const SERVICO = 'wardrobe-papi';
export const TIMEOUT_CONTADORES_MS = 2000;

const contadorValido = (valor) => Number.isSafeInteger(valor) && valor >= 0;

/**
 * @param {{ url: string, chaveInterna: string, timeoutMs?: number, fetch?: typeof fetch }} opcoes
 *   url: WARDROBE_PAPI_URL (ex.: http://wardrobe-papi:3006/api/v1)
 */
export function criarClienteWardrobePapi({ url, chaveInterna, timeoutMs = TIMEOUT_CONTADORES_MS, fetch }) {
  const cliente = criarClienteInterno({ servico: SERVICO, url, chaveInterna, timeoutMs, fetch });

  return {
    /**
     * GET /summary com X-User-Id: contadores do utilizador autenticado.
     * @param {number} idUtilizador vem sempre da autenticação (req.idUtilizador)
     * @returns {Promise<{ pecas: number, conjuntos: number, usos: number }>} só os três campos do contrato
     */
    async obterContadores(idUtilizador) {
      const resposta = await cliente.pedido('GET', '/summary', { idUtilizador });
      const { estado, corpo } = resposta;
      if (estado === 200 && [corpo?.pecas, corpo?.conjuntos, corpo?.usos].every(contadorValido)) {
        return { pecas: corpo.pecas, conjuntos: corpo.conjuntos, usos: corpo.usos };
      }
      throw respostaInesperada(SERVICO, 'GET /summary', resposta);
    },
  };
}

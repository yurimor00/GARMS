// Cliente da Account PAPI (contracts/account-papi.yaml 2.0.1): POST /accounts (ACC-01), GET /accounts/{id} (ACC-04)
// e GET /me/preferences (PER-04, PER-07).
// O transporte (chave interna, correlationId, tempo limite, 503 se não responder) é o criarClienteInterno
// do @garms/common, igual em todos os serviços; aqui fica só o que cada estado HTTP da Account PAPI quer dizer.
import { ErroApi, criarClienteInterno, respostaInesperada } from '@garms/common';

const SERVICO = 'account-papi';

const MENSAGEM_EMAIL_JA_REGISTADO =
  'Já existe uma conta com este email. Entre com o método que usou da primeira vez.';

// A app mostra esta mensagem no 503 (mais útil do que a genérica do @garms/common)
const MENSAGEM_INDISPONIVEL = 'Não foi possível carregar a conta. Tente daqui a pouco.';

/**
 * @param {{ url: string, chaveInterna: string, timeoutMs?: number, fetch?: typeof fetch }} opcoes
 *   url: ACCOUNT_PAPI_URL (ex.: http://account-papi:3004/api/v1)
 */
export function criarClienteAccountPapi({ url, chaveInterna, timeoutMs, fetch }) {
  const cliente = criarClienteInterno({ servico: SERVICO, url, chaveInterna, timeoutMs, fetch });

  return {
    /**
     * POST /accounts: obtém ou cria o Utilizador do `authSub` (idempotente).
     * @param {{ authSub: string, nome: string, email: string }} conta
     * @returns {Promise<number>} idUtilizador
     */
    async resolverConta(conta) {
      const resposta = await comMensagemDaConta(cliente.pedido('POST', '/accounts', { corpo: conta }));
      const { estado, corpo } = resposta;

      if ((estado === 200 || estado === 201) && Number.isInteger(corpo?.idUtilizador) && corpo.idUtilizador >= 1) {
        return corpo.idUtilizador;
      }
      if (estado === 409) {
        throw new ErroApi(409, 'EMAIL_JA_REGISTADO', corpo?.mensagem ?? MENSAGEM_EMAIL_JA_REGISTADO);
      }
      // 401 (chave interna errada), 422 (dados do token inválidos), 5xx ou conta sem idUtilizador:
      // problema do lado dos servidores, não do utilizador
      throw indisponivel(respostaInesperada(SERVICO, 'POST /accounts', resposta));
    },

    /**
     * GET /accounts/{idUtilizador} (ACC-04): dados da conta para o GET /me.
     * @param {number} idUtilizador vem sempre da autenticação (req.idUtilizador), nunca da app
     * @returns {Promise<object | null>} Conta, ou null se a conta já não existir (404)
     */
    async obterConta(idUtilizador) {
      const operacao = 'GET /accounts/{idUtilizador}';
      const resposta = await comMensagemDaConta(cliente.pedido('GET', `/accounts/${encodeURIComponent(idUtilizador)}`));
      const { estado, corpo } = resposta;

      if (estado === 200 && Number.isInteger(corpo?.idUtilizador)) return corpo;
      if (estado === 404) return null;
      // 422 (id inválido: bug nosso), 503 (a User SAPI falhou) ou resposta estranha
      throw indisponivel(respostaInesperada(SERVICO, operacao, resposta));
    },

    /**
     * GET /me/preferences (PER-04, PER-07), em nome do utilizador (X-User-Id).
     * @returns {Promise<object | null>} PreferenciasUtilizador, ou null se a conta já não existir (404)
     */
    async obterPreferencias(idUtilizador) {
      const operacao = 'GET /me/preferences';
      const resposta = await comMensagemDaConta(cliente.pedido('GET', '/me/preferences', { idUtilizador }));
      const { estado, corpo } = resposta;

      if (estado === 200 && Array.isArray(corpo?.estilos)) return corpo;
      if (estado === 404) return null;
      throw indisponivel(respostaInesperada(SERVICO, operacao, resposta));
    },
  };
}

/** Se a Account PAPI não responder, o 503 do cliente interno sai com a mensagem da conta. */
async function comMensagemDaConta(pedido) {
  try {
    return await pedido;
  } catch (erro) {
    throw indisponivel(erro);
  }
}

function indisponivel(erro) {
  if (erro instanceof ErroApi && erro.estado === 503) erro.message = MENSAGEM_INDISPONIVEL;
  return erro;
}
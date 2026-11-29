// Cliente da Account PAPI (contracts/account-papi.yaml 2.0.1). Por agora só o POST /accounts (ACC-01).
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

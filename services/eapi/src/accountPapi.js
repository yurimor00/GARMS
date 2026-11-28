// Cliente da Account PAPI (contracts/account-papi.yaml). Por agora só o POST /accounts (ACC-01).
// Envia sempre a chave interna (regra 1) e o correlationId (para seguir o pedido nos logs).
import { CABECALHO_CHAVE_INTERNA, ErroApi, obterCorrelationId, servicoIndisponivel } from '@garms/common';

const MENSAGEM_EMAIL_JA_REGISTADO =
  'Já existe uma conta com este email. Entre com o método que usou da primeira vez.';

/**
 * @param {{ url: string, chaveInterna: string, timeoutMs?: number, fetch?: typeof fetch }} opcoes
 *   url: ACCOUNT_PAPI_URL (ex.: http://account-papi:3004/api/v1)
 */
export function criarClienteAccountPapi({ url, chaveInterna, timeoutMs = 5000, fetch: fetchFn = fetch }) {
  const base = url.replace(/\/$/, '');

  return {
    /**
     * POST /accounts: obtém ou cria o Utilizador do `authSub` (idempotente).
     * @param {{ authSub: string, nome: string, email: string }} conta
     * @returns {Promise<number>} idUtilizador
     */
    async resolverConta(conta) {
      let resposta;
      try {
        resposta = await fetchFn(`${base}/accounts`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            [CABECALHO_CHAVE_INTERNA]: chaveInterna,
            'X-Correlation-Id': obterCorrelationId() ?? '',
          },
          body: JSON.stringify(conta),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (erro) {
        throw indisponivel(`Account PAPI não respondeu: ${erro.message}`);
      }

      const corpo = await resposta.json().catch(() => null);

      if (resposta.status === 200 || resposta.status === 201) {
        const id = corpo?.idUtilizador;
        if (!Number.isInteger(id) || id < 1) throw indisponivel('Account PAPI devolveu uma conta sem idUtilizador');
        return id;
      }
      if (resposta.status === 409) {
        throw new ErroApi(409, 'EMAIL_JA_REGISTADO', corpo?.mensagem ?? MENSAGEM_EMAIL_JA_REGISTADO);
      }
      // 401 (chave interna errada), 422 (dados do token inválidos) ou 5xx: problema do lado do servidor
      throw indisponivel(`Account PAPI respondeu ${resposta.status} (${corpo?.codigo ?? 'sem código'})`);
    },
  };
}

// 503 para fora; o detalhe fica na propriedade `causa` para o log
function indisponivel(causa) {
  const erro = servicoIndisponivel('Não foi possível carregar a conta. Tente daqui a pouco.');
  erro.causa = causa;
  return erro;
}

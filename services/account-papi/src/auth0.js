// Cliente da Management API do Auth0 (PER-08). A Account PAPI é o único serviço que fala com ela, com as
// credenciais machine-to-machine da aplicação «GARMS M2M» (AUTH0_M2M_CLIENT_ID / AUTH0_M2M_CLIENT_SECRET).
// Só faz uma coisa: apagar o utilizador do Auth0 quando a pessoa elimina a conta.
//
// - O token da Management API (client_credentials) fica guardado em memória até 1 minuto antes de expirar,
//   para não se pedir um token novo a cada eliminação.
// - 404 do Auth0 conta como sucesso: o utilizador já não existe (ex.: um pedido repetido depois de uma
//   falha a meio). Assim a eliminação pode sempre ser repetida.
// - Qualquer outra falha (sem credenciais, sem resposta, 401/403/429/5xx) → 502 AUTH_INDISPONIVEL. A
//   Account PAPI ainda não apagou nada nessa altura (ver src/contas.js).
import { ErroApi } from '@garms/common';

const TIMEOUT_MS = 5000;
const MARGEM_TOKEN_MS = 60_000;
export const MENSAGEM_AUTH_INDISPONIVEL = 'Não foi possível eliminar a conta. Tente daqui a pouco.';

/** 502 do contrato (contracts/account-papi.yaml, DELETE /me), com a causa só para o log. */
export function authIndisponivel(causa) {
  const erro = new ErroApi(502, 'AUTH_INDISPONIVEL', MENSAGEM_AUTH_INDISPONIVEL);
  erro.causa = causa;
  return erro;
}

/**
 * @param {{ dominio?: string, clientId?: string, clientSecret?: string, timeoutMs?: number, fetch?: typeof fetch }} opcoes
 *   dominio: AUTH0_MGMT_DOMAIN (o domínio do tenant, ex.: dev-xxxx.eu.auth0.com, não o custom domain).
 *   Sem as três variáveis, o cliente existe na mesma, mas cada eliminação responde 502.
 */
export function criarClienteAuth0({ dominio, clientId, clientSecret, timeoutMs = TIMEOUT_MS, fetch: fetchFn = fetch }) {
  const configurado = Boolean(dominio && clientId && clientSecret);
  const base = configurado ? `https://${dominio}` : null;
  let tokenGuardado = null; // { valor, expiraEm }

  async function pedir(url, opcoes, operacao) {
    try {
      return await fetchFn(url, { ...opcoes, signal: AbortSignal.timeout(timeoutMs) });
    } catch (erro) {
      const motivo = erro.name === 'TimeoutError' ? `sem resposta em ${timeoutMs} ms` : erro.message;
      throw authIndisponivel(`Auth0 não respondeu a ${operacao}: ${motivo}`);
    }
  }

  async function obterToken() {
    if (tokenGuardado && tokenGuardado.expiraEm > Date.now()) return tokenGuardado.valor;
    const resposta = await pedir(
      `${base}/oauth/token`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          grant_type: 'client_credentials',
          client_id: clientId,
          client_secret: clientSecret,
          audience: `${base}/api/v2/`,
        }),
      },
      'POST /oauth/token',
    );
    const corpo = await resposta.json().catch(() => null);
    if (resposta.status !== 200 || typeof corpo?.access_token !== 'string') {
      throw authIndisponivel(`Auth0 respondeu ${resposta.status} a POST /oauth/token`);
    }
    const duracaoMs = (Number(corpo.expires_in) || 3600) * 1000;
    tokenGuardado = { valor: corpo.access_token, expiraEm: Date.now() + duracaoMs - MARGEM_TOKEN_MS };
    return tokenGuardado.valor;
  }

  return {
    configurado,

    /**
     * Apaga o utilizador do Auth0 (DELETE /api/v2/users/{authSub}). Depois disto a pessoa já não
     * consegue iniciar sessão com esta conta.
     * @param {string} authSub o `sub` do Auth0 (ex.: auth0|abc, google-oauth2|123)
     */
    async eliminarUtilizador(authSub) {
      if (!configurado) {
        throw authIndisponivel('faltam AUTH0_MGMT_DOMAIN, AUTH0_M2M_CLIENT_ID ou AUTH0_M2M_CLIENT_SECRET');
      }
      const token = await obterToken();
      const resposta = await pedir(
        `${base}/api/v2/users/${encodeURIComponent(authSub)}`,
        { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } },
        'DELETE /api/v2/users/{id}',
      );
      if (resposta.status === 401) tokenGuardado = null; // token revogado: o próximo pedido pede outro
      if (resposta.status === 204 || resposta.status === 200 || resposta.status === 404) return;
      throw authIndisponivel(`Auth0 respondeu ${resposta.status} a DELETE /api/v2/users/{id}`);
    },
  };
}
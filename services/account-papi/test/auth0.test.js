// SCRUM-99 (PER-08): cliente da Management API do Auth0 com um fetch falso.
import { describe, expect, it, vi } from 'vitest';
import { criarClienteAuth0 } from '../src/auth0.js';

const CREDENCIAIS = { dominio: 'dev-teste.eu.auth0.com', clientId: 'id', clientSecret: 'segredo' };

/** fetch falso: POST /oauth/token dá um token; o DELETE responde `estadoDelete`. */
function fetchFalso({ estadoToken = 200, estadoDelete = 204, falhar } = {}) {
  return vi.fn(async (url, opcoes) => {
    if (falhar) throw new Error(falhar);
    if (url.endsWith('/oauth/token')) {
      const corpo = estadoToken === 200 ? { access_token: 'tok', expires_in: 86400 } : { error: 'access_denied' };
      return new Response(JSON.stringify(corpo), { status: estadoToken });
    }
    expect(opcoes.method).toBe('DELETE');
    return new Response(null, { status: estadoDelete });
  });
}

describe('Auth0 Management API: eliminarUtilizador', () => {
  it('pede um token client_credentials e apaga o utilizador (sub codificado no caminho)', async () => {
    const fetch = fetchFalso();
    await criarClienteAuth0({ ...CREDENCIAIS, fetch }).eliminarUtilizador('google-oauth2|123');

    const [urlToken, pedidoToken] = fetch.mock.calls[0];
    expect(urlToken).toBe('https://dev-teste.eu.auth0.com/oauth/token');
    expect(JSON.parse(pedidoToken.body)).toEqual({
      grant_type: 'client_credentials',
      client_id: 'id',
      client_secret: 'segredo',
      audience: 'https://dev-teste.eu.auth0.com/api/v2/',
    });
    const [urlDelete, pedidoDelete] = fetch.mock.calls[1];
    expect(urlDelete).toBe('https://dev-teste.eu.auth0.com/api/v2/users/google-oauth2%7C123');
    expect(pedidoDelete.headers.Authorization).toBe('Bearer tok');
  });

  it('reutiliza o token nas eliminações seguintes', async () => {
    const fetch = fetchFalso();
    const cliente = criarClienteAuth0({ ...CREDENCIAIS, fetch });
    await cliente.eliminarUtilizador('auth0|a');
    await cliente.eliminarUtilizador('auth0|b');
    expect(fetch.mock.calls.filter(([url]) => url.endsWith('/oauth/token'))).toHaveLength(1);
  });

  it('404 do Auth0 conta como sucesso (o utilizador já não existe)', async () => {
    await expect(
      criarClienteAuth0({ ...CREDENCIAIS, fetch: fetchFalso({ estadoDelete: 404 }) }).eliminarUtilizador('auth0|a'),
    ).resolves.toBeUndefined();
  });

  it.each([
    ['o DELETE responde 500', { estadoDelete: 500 }],
    ['o DELETE responde 429', { estadoDelete: 429 }],
    ['o token é recusado', { estadoToken: 401 }],
    ['o Auth0 não responde', { falhar: 'fetch failed' }],
  ])('502 AUTH_INDISPONIVEL quando %s', async (_, opcoes) => {
    const cliente = criarClienteAuth0({ ...CREDENCIAIS, fetch: fetchFalso(opcoes) });
    await expect(cliente.eliminarUtilizador('auth0|a')).rejects.toMatchObject({
      estado: 502,
      codigo: 'AUTH_INDISPONIVEL',
      causa: expect.any(String),
    });
  });

  it('sem credenciais: não está configurado e responde 502 sem fazer pedidos', async () => {
    const fetch = fetchFalso();
    const cliente = criarClienteAuth0({ fetch });
    expect(cliente.configurado).toBe(false);
    await expect(cliente.eliminarUtilizador('auth0|a')).rejects.toMatchObject({ estado: 502, codigo: 'AUTH_INDISPONIVEL' });
    expect(fetch).not.toHaveBeenCalled();
  });
});
// Partes comuns aos testes de desempenho (k6).
// - BASE_URL: a EAPI atrás do Traefik. Por omissão, o Traefik do cluster visto de dentro do container do k6.
// - Token real do utilizador de teste 1, pelo mesmo fluxo de teste do pytest (aplicação «GARMS Testes»,
//   grant Password). A validação do token na EAPI nunca é desligada.
import http from 'k6/http';
import { check, fail } from 'k6';

export const BASE_URL = (__ENV.BASE_URL || 'http://host.docker.internal').replace(/\/$/, '');
export const API = `${BASE_URL}/api/v1`;

const VARIAVEIS = [
  'AUTH0_DOMAIN',
  'AUTH0_AUDIENCE',
  'AUTH0_TEST_CLIENT_ID',
  'AUTH0_TEST_CLIENT_SECRET',
  'TEST_USER1_EMAIL',
  'TEST_USER1_PASSWORD',
];

/** Pede o access token ao Auth0 uma só vez (no setup), para não medir o Auth0 em cada pedido. */
export function obterToken() {
  const emFalta = VARIAVEIS.filter((nome) => !__ENV[nome]);
  if (emFalta.length) fail(`faltam variáveis de ambiente: ${emFalta.join(', ')}`);

  const resposta = http.post(
    `https://${__ENV.AUTH0_DOMAIN}/oauth/token`,
    {
      grant_type: 'password',
      client_id: __ENV.AUTH0_TEST_CLIENT_ID,
      client_secret: __ENV.AUTH0_TEST_CLIENT_SECRET,
      audience: __ENV.AUTH0_AUDIENCE,
      username: __ENV.TEST_USER1_EMAIL,
      password: __ENV.TEST_USER1_PASSWORD,
      scope: 'openid',
    },
    { tags: { nome: 'auth0' } },
  );
  // Só o código de estado na mensagem: o corpo pode trazer o token
  if (resposta.status !== 200) fail(`o Auth0 recusou o login de teste (HTTP ${resposta.status})`);
  return resposta.json('access_token');
}

/** GET autenticado à EAPI, com a etiqueta `nome` para os limites (thresholds) por endpoint. */
export function obter(token, caminho, nome) {
  const resposta = http.get(`${API}${caminho}`, {
    headers: { Authorization: `Bearer ${token}` },
    tags: { nome },
  });
  check(resposta, { [`${nome}: 200`]: (r) => r.status === 200 });
  return resposta;
}

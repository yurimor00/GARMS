// NFR-03 · WDB-01 · WDB-02: o catálogo de peças carrega em ≤ 2 s.
// O ecrã do guarda-roupa pede a primeira página de peças (miniaturas, GET /pieces) e o catálogo de opções
// (GET /catalog). Com 5 utilizadores ao mesmo tempo durante 1 minuto, 95 % dos pedidos têm de ficar abaixo
// de 2 s e quase nenhum pode falhar. Se um limite falhar, o k6 termina com código de saída diferente de 0.
import { check, sleep } from 'k6';
import { obter, obterToken } from './comum.js';

export const options = {
  scenarios: {
    catalogo: { executor: 'constant-vus', vus: 5, duration: '1m' },
  },
  thresholds: {
    'http_req_duration{nome:pieces}': ['p(95)<2000'],
    'http_req_duration{nome:catalog}': ['p(95)<2000'],
    'http_req_failed{nome:pieces}': ['rate<0.01'],
    'http_req_failed{nome:catalog}': ['rate<0.01'],
    checks: ['rate>0.99'],
  },
};

export function setup() {
  return { token: obterToken() };
}

export default function ({ token }) {
  const pecas = obter(token, '/pieces?page=1&size=20', 'pieces');
  check(pecas, { 'pieces: tem X-Total-Count': (r) => r.headers['X-Total-Count'] !== undefined });
  obter(token, '/catalog', 'catalog');
  sleep(1); // o tempo de uma pessoa a olhar para o ecrã
}

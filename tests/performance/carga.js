// Carga na EAPI com várias réplicas atrás do Traefik (load balancer).
// Sobe até 20 e depois até 50 utilizadores virtuais, que abrem o Início (GET /me), o guarda-roupa
// (GET /pieces) e o catálogo (GET /catalog). Limites: menos de 1 % de erros e 95 % dos pedidos abaixo de 2 s.
// A distribuição dos pedidos pelas réplicas conta-se depois nos logs de cada pod (ver README).
import { sleep } from 'k6';
import { obter, obterToken } from './comum.js';

export const options = {
  scenarios: {
    carga: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '30s', target: 20 },
        { duration: '1m', target: 20 },
        { duration: '30s', target: 50 },
        { duration: '1m', target: 50 },
        { duration: '30s', target: 0 },
      ],
      gracefulRampDown: '10s',
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<2000'],
    'http_req_duration{nome:pieces}': ['p(95)<2000'],
  },
};

export function setup() {
  return { token: obterToken() };
}

export default function ({ token }) {
  obter(token, '/me', 'me');
  obter(token, '/pieces?page=1&size=20', 'pieces');
  obter(token, '/catalog', 'catalog');
  sleep(1);
}

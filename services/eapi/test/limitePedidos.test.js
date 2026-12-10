// Rate limiting da EAPI (#71): 429 DemasiadosPedidos por utilizador, com Retry-After (contracts/openapi.yaml).
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import express from 'express';
import { MemoryStore } from 'express-rate-limit';
import { criarLogger } from '@garms/common';
import { criarApp } from '../src/app.js';
import { lerConfig } from '../src/config.js';
import { limitarPedidos } from '../src/limitePedidos.js';

const logger = criarLogger({ servico: 'eapi', nivel: 'silent' });

// Token falso já validado: o sub vem do cabeçalho X-Sub do teste, como o validarToken deixaria em req.auth
const tokenFalso = (req, res, next) => {
  req.auth = { payload: { sub: req.get('X-Sub') ?? 'auth0|ana' } };
  req.idUtilizador = 7;
  next();
};

function appCom(limitador) {
  const rota = express.Router();
  rota.get('/ping', (req, res) => res.json({ ok: true }));
  return criarApp({ logger, autenticar: [tokenFalso, limitador], rotas: [rota] });
}

async function pedir(app, vezes, sub = 'auth0|ana') {
  let resposta;
  for (let i = 0; i < vezes; i += 1) resposta = await request(app).get('/api/v1/ping').set('X-Sub', sub);
  return resposta;
}

describe('EAPI: rate limiting (#71)', () => {
  it('passado o limite, responde 429 DEMASIADOS_PEDIDOS no formato Erro, com Retry-After', async () => {
    const app = appCom(limitarPedidos({ limitePorMinuto: 3, store: new MemoryStore(), logger }));

    expect((await pedir(app, 3)).status).toBe(200);
    const res = await pedir(app, 1);

    expect(res.status).toBe(429);
    expect(res.body).toEqual({ codigo: 'DEMASIADOS_PEDIDOS', mensagem: 'Demasiados pedidos. Tente daqui a pouco.' });
    const retryAfter = Number(res.headers['retry-after']);
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(60);
    expect(res.headers['x-correlation-id']).toBeTruthy();
  });

  it('mostra o limite e o que falta nos cabeçalhos RateLimit', async () => {
    const app = appCom(limitarPedidos({ limitePorMinuto: 5, store: new MemoryStore(), logger }));
    const res = await pedir(app, 2);
    expect(res.headers['ratelimit-policy']).toBe('5;w=60');
    expect(res.headers.ratelimit).toMatch(/limit=5, remaining=3/);
  });

  it('conta por utilizador: o limite de um não afeta outro', async () => {
    const app = appCom(limitarPedidos({ limitePorMinuto: 2, store: new MemoryStore(), logger }));
    expect((await pedir(app, 3, 'auth0|ana')).status).toBe(429);
    expect((await pedir(app, 1, 'google-oauth2|rui')).status).toBe(200);
  });

  it('as réplicas partilham o contador: duas apps com o mesmo store somam os pedidos', async () => {
    const partilhado = new MemoryStore();
    const replica1 = appCom(limitarPedidos({ limitePorMinuto: 2, store: partilhado, logger }));
    const replica2 = appCom(limitarPedidos({ limitePorMinuto: 2, store: partilhado, logger }));

    await pedir(replica1, 1);
    await pedir(replica2, 1);
    expect((await pedir(replica1, 1)).status).toBe(429);
  });

  it('com o Redis desligado, deixa passar sem enviar comandos (não fica à espera da fila do cliente)', async () => {
    const redis = { isReady: false, sendCommand: vi.fn(() => new Promise(() => {})) };
    const app = appCom(limitarPedidos({ limitePorMinuto: 1, redis, logger }));

    expect((await pedir(app, 3)).status).toBe(200);
    // Só o carregamento dos scripts no arranque (fica na fila até o Redis ligar); nenhum por pedido
    const comandos = redis.sendCommand.mock.calls.map(([argumentos]) => argumentos.slice(0, 2).join(' '));
    expect(comandos.every((comando) => comando === 'SCRIPT LOAD')).toBe(true);
  });

  it('se o Redis falhar a meio, deixa passar e regista um aviso', async () => {
    const aviso = vi.fn();
    const storeEmFalha = { init() {}, increment: () => Promise.reject(new Error('ligação perdida')), decrement() {}, resetKey() {} };
    const app = appCom(limitarPedidos({ limitePorMinuto: 1, store: storeEmFalha, logger: { warn: aviso } }));

    expect((await pedir(app, 2)).status).toBe(200);
    expect(aviso).toHaveBeenCalledWith({ erro: 'ligação perdida' }, 'rate limiting sem Redis: pedido deixado passar');
  });

  it('os health checks não contam (o Kubernetes chama-os muitas vezes)', async () => {
    const app = appCom(limitarPedidos({ limitePorMinuto: 1, store: new MemoryStore(), logger }));
    for (let i = 0; i < 3; i += 1) expect((await request(app).get('/health/live')).status).toBe(200);
  });
});

describe('EAPI: config do rate limiting', () => {
  const base = {
    REDIS_URL: 'redis://x',
    RABBITMQ_URL: 'amqp://x',
    AUTH0_DOMAIN: 'login.garms.pt',
    AUTH0_AUDIENCE: 'https://api.garms.pt',
    ACCOUNT_PAPI_URL: 'http://a',
    WARDROBE_PAPI_URL: 'http://w',
    WARDROBE_SAPI_URL: 'http://ws',
    WEATHER_SAPI_URL: 'http://m',
    INTERNAL_API_KEY: 'k',
  };

  it('300 pedidos por minuto por omissão', () => {
    expect(lerConfig(base).limitePedidosPorMinuto).toBe(300);
  });

  it('RATE_LIMIT_PER_MINUTE muda o limite e recusa valores inválidos', () => {
    expect(lerConfig({ ...base, RATE_LIMIT_PER_MINUTE: '5000' }).limitePedidosPorMinuto).toBe(5000);
    expect(() => lerConfig({ ...base, RATE_LIMIT_PER_MINUTE: '0' })).toThrow(/RATE_LIMIT_PER_MINUTE/);
    expect(() => lerConfig({ ...base, RATE_LIMIT_PER_MINUTE: 'muitos' })).toThrow(/RATE_LIMIT_PER_MINUTE/);
  });
});

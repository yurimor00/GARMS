import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { criarLogger, naoAutenticado } from '@garms/common';
import { criarApp } from '../src/app.js';
import { lerConfig } from '../src/config.js';

const logger = criarLogger({ servico: 'eapi', nivel: 'silent' });

// Autenticação falsa: deixa passar e marca o pedido, ou recusa como faria o validarToken
const deixaPassar = (req, res, next) => {
  req.idUtilizador = 7;
  next();
};
const recusa = (req, res, next) => next(naoAutenticado());

describe('EAPI: app', () => {
  it('/health mostra o estado do Redis e do RabbitMQ', async () => {
    const app = criarApp({
      logger,
      autenticar: [recusa],
      versao: '0.1.0',
      verificacoes: { redis: async () => {}, rabbitmq: () => Promise.reject(new Error('em baixo')) },
    });
    const res = await request(app).get('/health');
    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({ servico: 'eapi', dependencias: { redis: 'ok', rabbitmq: 'falha' } });
  });

  it('rota desconhecida responde 404 no formato Erro, com X-Correlation-Id', async () => {
    const res = await request(criarApp({ logger, autenticar: [recusa] })).get('/nao-existe');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ codigo: 'NAO_ENCONTRADO', mensagem: 'Rota não encontrada.' });
    expect(res.headers['x-correlation-id']).toBeTruthy();
  });

  it('todo o /api/v1 passa pela autenticação: sem sessão, 401 mesmo numa rota que não existe', async () => {
    const res = await request(criarApp({ logger, autenticar: [recusa] })).get('/api/v1/nao-existe');
    expect(res.status).toBe(401);
    expect(res.body.codigo).toBe('NAO_AUTENTICADO');
  });

  it('com sessão, uma rota de /api/v1 que não existe responde 404', async () => {
    const res = await request(criarApp({ logger, autenticar: [deixaPassar] })).get('/api/v1/nao-existe');
    expect(res.status).toBe(404);
  });

  it('os health checks não precisam de token (o Kubernetes chama-os sem token)', async () => {
    const res = await request(criarApp({ logger, autenticar: [recusa] })).get('/health/live');
    expect(res.status).toBe(200);
  });

  it('não arranca sem autenticação no /api/v1', () => {
    expect(() => criarApp({ logger })).toThrow(/autenticação/);
    expect(() => criarApp({ logger, autenticar: [] })).toThrow(/autenticação/);
  });

  it('não revela a tecnologia (sem X-Powered-By)', async () => {
    const res = await request(criarApp({ logger, autenticar: [recusa] })).get('/health/live');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });
});

describe('EAPI: config', () => {
  const base = {
    REDIS_URL: 'redis://localhost:6379',
    RABBITMQ_URL: 'amqp://localhost',
    AUTH0_DOMAIN: 'login.garms.pt',
    AUTH0_AUDIENCE: 'https://garms.pt/api',
    ACCOUNT_PAPI_URL: 'http://localhost:3004/api/v1',
    WARDROBE_PAPI_URL: 'http://localhost:3006/api/v1',
    WARDROBE_SAPI_URL: 'http://localhost:3002/api/v1',
    WEATHER_SAPI_URL: 'http://localhost:3003/api/v1',
    INTERNAL_API_KEY: 'chave',
  };

  it('valores por omissão', () => {
    expect(lerConfig(base)).toEqual({
      porta: 3000,
      nivelLog: 'info',
      redisUrl: base.REDIS_URL,
      rabbitmqUrl: base.RABBITMQ_URL,
      auth0Dominio: 'login.garms.pt',
      auth0Audience: 'https://garms.pt/api',
      accountPapiUrl: base.ACCOUNT_PAPI_URL,
      wardrobePapiUrl: base.WARDROBE_PAPI_URL,
      wardrobeSapiUrl: base.WARDROBE_SAPI_URL,
      weatherSapiUrl: base.WEATHER_SAPI_URL,
      chaveInterna: 'chave',
      trustProxy: false,
      limitePedidosPorMinuto: 300,
    });
  });

  it('falha no arranque se faltar uma variável obrigatória', () => {
    expect(() => lerConfig({ REDIS_URL: 'x' })).toThrow(/RABBITMQ_URL/);
    for (const nome of ['AUTH0_DOMAIN', 'AUTH0_AUDIENCE', 'ACCOUNT_PAPI_URL', 'WARDROBE_PAPI_URL', 'WARDROBE_SAPI_URL', 'WEATHER_SAPI_URL', 'INTERNAL_API_KEY']) {
      expect(() => lerConfig({ ...base, [nome]: '' })).toThrow(new RegExp(nome));
    }
  });

  it('AUTH0_DOMAIN: aceita com https:// ou barra no fim, e recusa o que não é um domínio', () => {
    expect(lerConfig({ ...base, AUTH0_DOMAIN: 'https://login.garms.pt/' }).auth0Dominio).toBe('login.garms.pt');
    expect(() => lerConfig({ ...base, AUTH0_DOMAIN: 'login.garms.pt/x y' })).toThrow(/AUTH0_DOMAIN inválido/);
  });

  it('recusa um LOG_LEVEL que não existe', () => {
    expect(() => lerConfig({ ...base, LOG_LEVEL: 'verbose' })).toThrow(/LOG_LEVEL/);
  });

  it('ignora EAPI_PORT, que o Kubernetes injeta como tcp://IP:porta para o Service "eapi"', () => {
    expect(lerConfig({ ...base, EAPI_PORT: 'tcp://10.105.0.1:3000' }).porta).toBe(3000);
  });

  it('PORT e TRUST_PROXY: aceita inteiros válidos e recusa o resto no arranque', () => {
    expect(lerConfig({ ...base, PORT: '8080', TRUST_PROXY: '1' })).toMatchObject({ porta: 8080, trustProxy: 1 });
    expect(lerConfig({ ...base, TRUST_PROXY: '' }).trustProxy).toBe(false);
    for (const PORT of ['abc', '0', '70000', 'tcp://1.2.3.4:3000']) {
      expect(() => lerConfig({ ...base, PORT })).toThrow(/PORT inválido/);
    }
    expect(() => lerConfig({ ...base, TRUST_PROXY: 'sim' })).toThrow(/TRUST_PROXY inválido/);
  });
});

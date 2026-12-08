import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { criarLogger } from '@garms/common';
import { criarApp } from '../src/app.js';
import { lerConfig } from '../src/config.js';

const logger = criarLogger({ servico: 'account-papi', nivel: 'silent' });
const CHAVE = 'chave-de-teste';
const app = () => criarApp({ logger, chaveInterna: CHAVE });

describe('Account PAPI: app', () => {
  it('/health responde 200 sem dependências e sem chave interna (probes do Kubernetes)', async () => {
    const res = await request(app()).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ estado: 'ok', servico: 'account-papi', dependencias: {} });
  });

  it('/health/live responde 200', async () => {
    expect((await request(app()).get('/health/live')).status).toBe(200);
  });

  it('sem X-Internal-Api-Key: 401 NAO_AUTORIZADO no formato Erro (regra 1)', async () => {
    const res = await request(app()).post('/api/v1/accounts').send({});
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ codigo: 'NAO_AUTORIZADO', mensagem: 'Chave interna em falta ou inválida.' });
  });

  it('com a chave certa, uma rota que não existe dá 404 no formato Erro', async () => {
    const res = await request(app()).get('/api/v1/nao-existe').set('X-Internal-Api-Key', CHAVE);
    expect(res.status).toBe(404);
    expect(res.body.codigo).toBe('NAO_ENCONTRADO');
  });

  it('reutiliza o X-Correlation-Id recebido (vem da EAPI)', async () => {
    const res = await request(app()).get('/health/live').set('X-Correlation-Id', 'pedido-123');
    expect(res.headers['x-correlation-id']).toBe('pedido-123');
  });
});

describe('Account PAPI: config', () => {
  const base = {
    INTERNAL_API_KEY: 'chave',
    USER_SAPI_URL: 'http://user-sapi:3001/api/v1',
    RABBITMQ_URL: 'amqp://garms:pw@rabbitmq:5672/garms',
  };

  it('valores por omissão: porta 3004 e logs em info', () => {
    expect(lerConfig(base)).toEqual({
      porta: 3004,
      nivelLog: 'info',
      chaveInterna: 'chave',
      userSapiUrl: 'http://user-sapi:3001/api/v1',
      rabbitmqUrl: 'amqp://garms:pw@rabbitmq:5672/garms',
      // SCRUM-99: credenciais da Management API do Auth0 são opcionais
      auth0: { dominio: undefined, clientId: undefined, clientSecret: undefined },
    });
  });

  it('SCRUM-99: lê as credenciais M2M do Auth0 (sem https:// nem / no fim do domínio)', () => {
    const config = lerConfig({
      ...base,
      AUTH0_MGMT_DOMAIN: 'https://dev-teste.eu.auth0.com/',
      AUTH0_M2M_CLIENT_ID: 'id',
      AUTH0_M2M_CLIENT_SECRET: 'segredo',
    });
    expect(config.auth0).toEqual({ dominio: 'dev-teste.eu.auth0.com', clientId: 'id', clientSecret: 'segredo' });
  });

  it('SCRUM-99: recusa um AUTH0_MGMT_DOMAIN inválido', () => {
    expect(() => lerConfig({ ...base, AUTH0_MGMT_DOMAIN: 'dev teste/x' })).toThrow(/AUTH0_MGMT_DOMAIN inválido/);
  });

  it('falha no arranque se faltar a chave interna, o endereço da User SAPI ou o do RabbitMQ (SCRUM-124)', () => {
    expect(() => lerConfig({})).toThrow(/INTERNAL_API_KEY, USER_SAPI_URL, RABBITMQ_URL/);
  });

  it.each([
    [{ PORT: '0' }, /PORT inválido/],
    [{ PORT: 'tcp://10.0.0.1:3004' }, /PORT inválido/],
    [{ LOG_LEVEL: 'verbose' }, /LOG_LEVEL inválido/],
    [{ USER_SAPI_URL: 'user-sapi:3001' }, /USER_SAPI_URL inválido/],
    [{ RABBITMQ_URL: 'http://rabbitmq:5672' }, /RABBITMQ_URL inválido/],
  ])('recusa valores inválidos: %o', (extra, mensagem) => {
    expect(() => lerConfig({ ...base, ...extra })).toThrow(mensagem);
  });
});

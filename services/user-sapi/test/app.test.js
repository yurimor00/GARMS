import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { criarLogger } from '@garms/common';
import { criarApp } from '../src/app.js';
import { lerConfig } from '../src/config.js';

const logger = criarLogger({ servico: 'user-sapi', nivel: 'silent' });
const CHAVE = 'chave-de-teste';

describe('User SAPI: app', () => {
  it('/health mostra o estado do MySQL (503 se a BD não responder)', async () => {
    const app = criarApp({
      logger,
      chaveInterna: CHAVE,
      verificacoes: { mysql: () => Promise.reject(new Error('ECONNREFUSED')) },
    });
    const res = await request(app).get('/health');
    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({ servico: 'user-sapi', dependencias: { mysql: 'falha' } });
  });

  it('/health/live responde 200 mesmo com a BD em baixo e sem chave interna (probes do Kubernetes)', async () => {
    const app = criarApp({ logger, chaveInterna: CHAVE, verificacoes: { mysql: () => Promise.reject(new Error('x')) } });
    const res = await request(app).get('/health/live');
    expect(res.status).toBe(200);
  });

  it('sem X-Internal-Api-Key: 401 NAO_AUTORIZADO no formato Erro (regra 1)', async () => {
    const res = await request(criarApp({ logger, chaveInterna: CHAVE })).get('/api/v1/users?authSub=x');
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ codigo: 'NAO_AUTORIZADO', mensagem: 'Chave interna em falta ou inválida.' });
  });

  it('com a chave errada também é 401', async () => {
    const res = await request(criarApp({ logger, chaveInterna: CHAVE }))
      .get('/api/v1/users?authSub=x')
      .set('X-Internal-Api-Key', 'outra-chave');
    expect(res.status).toBe(401);
  });

  it('com a chave certa, uma rota que não existe dá 404 no formato Erro', async () => {
    const res = await request(criarApp({ logger, chaveInterna: CHAVE }))
      .get('/api/v1/nao-existe')
      .set('X-Internal-Api-Key', CHAVE);
    expect(res.status).toBe(404);
    expect(res.body.codigo).toBe('NAO_ENCONTRADO');
  });

  it('reutiliza o X-Correlation-Id recebido (vem da EAPI pela Account PAPI)', async () => {
    const res = await request(criarApp({ logger, chaveInterna: CHAVE }))
      .get('/health/live')
      .set('X-Correlation-Id', 'pedido-123');
    expect(res.headers['x-correlation-id']).toBe('pedido-123');
  });
});

describe('User SAPI: config', () => {
  const base = {
    INTERNAL_API_KEY: 'chave',
    MYSQL_HOST: 'mysql',
    MYSQL_USER: 'garms_user_sapi',
    MYSQL_PASSWORD: 'segredo',
    MYSQL_DB_PRINCIPAL: 'dw_principal',
  };

  it('valores por omissão: porta 3001 e TLS verificado', () => {
    const config = lerConfig(base);
    expect(config).toMatchObject({ porta: 3001, nivelLog: 'info', chaveInterna: 'chave' });
    expect(config.mysql).toMatchObject({ host: 'mysql', baseDados: 'dw_principal', verificarCertificado: true });
  });

  it('falha no arranque sem a chave interna ou sem o MySQL', () => {
    expect(() => lerConfig({ ...base, INTERNAL_API_KEY: '' })).toThrow(/INTERNAL_API_KEY/);
    expect(() => lerConfig({ ...base, MYSQL_HOST: '' })).toThrow(/MYSQL_HOST/);
  });

  it('ignora USER_SAPI_PORT (o Kubernetes injeta tcp://…) e recusa PORT e LOG_LEVEL inválidos', () => {
    expect(lerConfig({ ...base, USER_SAPI_PORT: 'tcp://10.0.0.1:3001' }).porta).toBe(3001);
    expect(() => lerConfig({ ...base, PORT: 'abc' })).toThrow(/PORT inválido/);
    expect(() => lerConfig({ ...base, LOG_LEVEL: 'verbose' })).toThrow(/LOG_LEVEL/);
  });
});

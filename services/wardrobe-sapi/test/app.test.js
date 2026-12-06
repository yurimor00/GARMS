import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { criarLogger } from '@garms/common';
import { criarApp } from '../src/app.js';
import { lerConfig } from '../src/config.js';

const logger = criarLogger({ servico: 'wardrobe-sapi', nivel: 'silent' });
const CHAVE = 'chave-de-teste';

describe('Wardrobe SAPI: app', () => {
  it('/health mostra o estado do MySQL (503 se a BD não responder)', async () => {
    const app = criarApp({
      logger,
      chaveInterna: CHAVE,
      verificacoes: { mysql: () => Promise.reject(new Error('ECONNREFUSED')) },
    });
    const res = await request(app).get('/health');
    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({ servico: 'wardrobe-sapi', dependencias: { mysql: 'falha' } });
  });

  it('/health responde 200 com o MySQL a responder', async () => {
    const app = criarApp({ logger, chaveInterna: CHAVE, verificacoes: { mysql: () => Promise.resolve() } });
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ servico: 'wardrobe-sapi', dependencias: { mysql: 'ok' } });
  });

  it('/health/live responde 200 mesmo com a BD em baixo e sem chave interna (probes do Kubernetes)', async () => {
    const app = criarApp({ logger, chaveInterna: CHAVE, verificacoes: { mysql: () => Promise.reject(new Error('x')) } });
    const res = await request(app).get('/health/live');
    expect(res.status).toBe(200);
  });

  it('sem X-Internal-Api-Key: 401 NAO_AUTORIZADO no formato Erro (regra 1)', async () => {
    const res = await request(criarApp({ logger, chaveInterna: CHAVE })).get('/api/v1/catalog');
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ codigo: 'NAO_AUTORIZADO', mensagem: 'Chave interna em falta ou inválida.' });
  });

  it('com a chave errada também é 401', async () => {
    const res = await request(criarApp({ logger, chaveInterna: CHAVE }))
      .get('/api/v1/catalog')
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

  it('reutiliza o X-Correlation-Id recebido (vem da EAPI pela Wardrobe PAPI)', async () => {
    const res = await request(criarApp({ logger, chaveInterna: CHAVE }))
      .get('/health/live')
      .set('X-Correlation-Id', 'pedido-123');
    expect(res.headers['x-correlation-id']).toBe('pedido-123');
  });
});

describe('Wardrobe SAPI: config', () => {
  const base = {
    INTERNAL_API_KEY: 'chave',
    MYSQL_HOST: 'mysql',
    MYSQL_USER: 'garms_wardrobe_sapi',
    MYSQL_PASSWORD: 'segredo',
    MYSQL_DB_PRINCIPAL: 'dw_principal',
  };

  it('valores por omissão: porta 3002 e TLS verificado', () => {
    const config = lerConfig(base);
    expect(config).toMatchObject({ porta: 3002, nivelLog: 'info', chaveInterna: 'chave' });
    expect(config.mysql).toMatchObject({ host: 'mysql', baseDados: 'dw_principal', verificarCertificado: true });
  });

  it('falha no arranque sem a chave interna ou sem o MySQL', () => {
    expect(() => lerConfig({ ...base, INTERNAL_API_KEY: '' })).toThrow(/INTERNAL_API_KEY/);
    expect(() => lerConfig({ ...base, MYSQL_HOST: '' })).toThrow(/MYSQL_HOST/);
  });

  it('ignora WARDROBE_SAPI_PORT (o Kubernetes injeta tcp://…) e recusa PORT e LOG_LEVEL inválidos', () => {
    expect(lerConfig({ ...base, WARDROBE_SAPI_PORT: 'tcp://10.0.0.1:3002' }).porta).toBe(3002);
    expect(lerConfig({ ...base, PORT: '4000' }).porta).toBe(4000);
    expect(() => lerConfig({ ...base, PORT: 'abc' })).toThrow(/PORT inválido/);
    expect(() => lerConfig({ ...base, LOG_LEVEL: 'verbose' })).toThrow(/LOG_LEVEL/);
  });

  it('Supabase opcional: sem as duas chaves fica null (arranca sem armazenamento); bucket «fotos» por omissão', () => {
    expect(lerConfig(base).supabase).toBeNull();
    expect(lerConfig({ ...base, SUPABASE_URL: 'https://p.supabase.co' }).supabase).toBeNull();
    const comChaves = { ...base, SUPABASE_URL: 'https://p.supabase.co', SUPABASE_SERVICE_KEY: 'segredo' };
    expect(lerConfig(comChaves).supabase).toEqual({ url: 'https://p.supabase.co', chave: 'segredo', bucket: 'fotos' });
    expect(lerConfig({ ...comChaves, SUPABASE_BUCKET: 'outro' }).supabase.bucket).toBe('outro');
  });
});

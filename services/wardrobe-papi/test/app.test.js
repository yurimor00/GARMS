import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { criarLogger } from '@garms/common';
import { criarApp } from '../src/app.js';
import { lerConfig } from '../src/config.js';

const logger = criarLogger({ servico: 'wardrobe-papi', nivel: 'silent' });
const CHAVE = 'chave-de-teste';

describe('Wardrobe PAPI: app', () => {
  it('/health e /health/live respondem 200 sem chave interna (probes do Kubernetes)', async () => {
    const app = criarApp({ logger, chaveInterna: CHAVE });
    const saude = await request(app).get('/health');
    expect(saude.status).toBe(200);
    expect(saude.body).toMatchObject({ servico: 'wardrobe-papi' });
    expect((await request(app).get('/health/live')).status).toBe(200);
  });

  it('sem X-Internal-Api-Key: 401 NAO_AUTORIZADO no formato Erro (regra 1)', async () => {
    const res = await request(criarApp({ logger, chaveInterna: CHAVE })).get('/api/v1/pieces').set('X-User-Id', '7');
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ codigo: 'NAO_AUTORIZADO', mensagem: 'Chave interna em falta ou inválida.' });
  });

  it.each([undefined, '', 'abc', '0', '7.5', '-1'])('X-User-Id %j: 422 no campo X-User-Id (regra 3)', async (valor) => {
    const pedido = request(criarApp({ logger, chaveInterna: CHAVE }))
      .get('/api/v1/pieces')
      .set('X-Internal-Api-Key', CHAVE);
    if (valor !== undefined) pedido.set('X-User-Id', valor);
    const res = await pedido;
    expect(res.status).toBe(422);
    expect(res.body).toEqual({
      codigo: 'VALIDACAO',
      mensagem: 'Há campos inválidos.',
      campos: [{ campo: 'X-User-Id', erro: 'tem de ser um inteiro maior ou igual a 1' }],
    });
  });

  it('com chave e X-User-Id, uma rota que não existe dá 404 no formato Erro', async () => {
    const res = await request(criarApp({ logger, chaveInterna: CHAVE }))
      .get('/api/v1/nao-existe')
      .set('X-Internal-Api-Key', CHAVE)
      .set('X-User-Id', '7');
    expect(res.status).toBe(404);
    expect(res.body.codigo).toBe('NAO_ENCONTRADO');
  });

  it('reutiliza o X-Correlation-Id recebido (vem da EAPI)', async () => {
    const res = await request(criarApp({ logger, chaveInterna: CHAVE }))
      .get('/health/live')
      .set('X-Correlation-Id', 'pedido-123');
    expect(res.headers['x-correlation-id']).toBe('pedido-123');
  });
});

describe('Wardrobe PAPI: config', () => {
  const base = {
    INTERNAL_API_KEY: 'chave',
    WARDROBE_SAPI_URL: 'http://wardrobe-sapi:3002/api/v1',
    RABBITMQ_URL: 'amqp://garms:segredo@rabbitmq:5672/garms',
  };

  it('valores por omissão: porta 3006 e nível info', () => {
    expect(lerConfig(base)).toEqual({
      porta: 3006,
      nivelLog: 'info',
      chaveInterna: 'chave',
      wardrobeSapiUrl: 'http://wardrobe-sapi:3002/api/v1',
      rabbitmqUrl: 'amqp://garms:segredo@rabbitmq:5672/garms',
    });
  });

  it('falha no arranque sem as variáveis obrigatórias', () => {
    expect(() => lerConfig({})).toThrow(/INTERNAL_API_KEY, WARDROBE_SAPI_URL, RABBITMQ_URL/);
  });

  it('recusa URLs, PORT e LOG_LEVEL inválidos; ignora WARDROBE_PAPI_PORT do Kubernetes', () => {
    expect(() => lerConfig({ ...base, WARDROBE_SAPI_URL: 'wardrobe-sapi' })).toThrow(/WARDROBE_SAPI_URL inválido/);
    expect(() => lerConfig({ ...base, RABBITMQ_URL: 'http://x' })).toThrow(/RABBITMQ_URL inválido/);
    expect(() => lerConfig({ ...base, PORT: 'abc' })).toThrow(/PORT inválido/);
    expect(() => lerConfig({ ...base, LOG_LEVEL: 'verbose' })).toThrow(/LOG_LEVEL/);
    expect(lerConfig({ ...base, WARDROBE_PAPI_PORT: 'tcp://10.0.0.1:3006' }).porta).toBe(3006);
    expect(lerConfig({ ...base, PORT: '4006' }).porta).toBe(4006);
  });

  it('a mensagem de erro do RABBITMQ_URL não mostra a password', () => {
    expect(() => lerConfig({ ...base, RABBITMQ_URL: 'http://garms:segredo@x' })).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining('segredo') }),
    );
  });
});

// SCRUM-103 (SUG-07): webhook de alertas do Tomorrow.io na EAPI. Assinatura X-Signature: t=…,sig=HMAC(segredo, t),
// tolerância de 5 min, 202 logo e reencaminhamento em segundo plano, 503 sem segredo.
import { createHmac } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { criarLogger, naoAutenticado } from '@garms/common';
import { criarApp } from '../src/app.js';
import { lerConfig } from '../src/config.js';
import { CAMINHO_WEBHOOK, assinaturaValida, rotaWebhookAlertas } from '../src/webhookAlertas.js';

const logger = criarLogger({ servico: 'eapi', nivel: 'silent' });
const SEGREDO = 'segredo-de-teste';
const AGORA = 1_765_200_000_000; // ms
const T = String(AGORA / 1000);
const assinar = (t = T, segredo = SEGREDO) => `t=${t},sig=${createHmac('sha256', segredo).update(t).digest('hex')}`;
const CORPO = { data: { alert: { id: 'a1' }, locations: [{ id: 'garms-ponta-delgada' }], notification: { type: 'START' } } };

/** A autenticação recusa tudo: prova que o webhook não passa pelo token do Auth0. */
function montar({ segredo = SEGREDO, registarAlerta = vi.fn(async () => ({})) } = {}) {
  const log = { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn(), child: () => log };
  const app = criarApp({
    logger,
    autenticar: [(req, res, next) => next(naoAutenticado())],
    webhooks: [rotaWebhookAlertas({ segredo, weatherSapi: { registarAlerta }, logger: log, agora: () => AGORA })],
  });
  return { app, registarAlerta, log };
}

describe('assinaturaValida', () => {
  it('aceita a assinatura certa', () => {
    expect(assinaturaValida(assinar(), SEGREDO, AGORA)).toBe(true);
  });

  it('aceita até 5 minutos de diferença, nos dois sentidos', () => {
    expect(assinaturaValida(assinar(String(AGORA / 1000 - 300)), SEGREDO, AGORA)).toBe(true);
    expect(assinaturaValida(assinar(String(AGORA / 1000 + 300)), SEGREDO, AGORA)).toBe(true);
  });

  it.each([
    ['sem cabeçalho', undefined],
    ['vazio', ''],
    ['sem sig', `t=${T}`],
    ['sem t', `sig=${'a'.repeat(64)}`],
    ['sig que não é hex de 64', `t=${T},sig=xyz`],
    ['t que não é número', `t=ontem,sig=${'a'.repeat(64)}`],
    ['outro segredo', assinar(T, 'outro')],
    ['velha (mais de 5 min)', assinar(String(AGORA / 1000 - 301))],
    ['do futuro (mais de 5 min)', assinar(String(AGORA / 1000 + 301))],
  ])('recusa: %s', (_caso, cabecalho) => {
    expect(assinaturaValida(cabecalho, SEGREDO, AGORA)).toBe(false);
  });
});

describe(`POST ${CAMINHO_WEBHOOK} (SUG-07)`, () => {
  it('assinatura certa: 202 sem token e reencaminha o corpo tal como veio', async () => {
    const { app, registarAlerta } = montar();
    const texto = JSON.stringify(CORPO);
    const res = await request(app)
      .post(CAMINHO_WEBHOOK)
      .set('Content-Type', 'application/json')
      .set('X-Signature', assinar())
      .send(texto);
    expect(res.status).toBe(202);
    await vi.waitFor(() => expect(registarAlerta).toHaveBeenCalledTimes(1));
    const [{ dados, tipo }] = registarAlerta.mock.calls[0];
    expect(tipo).toBe('application/json');
    expect(Buffer.from(dados).toString('utf8')).toBe(texto);
  });

  it('assinatura errada: 401 ASSINATURA_INVALIDA e não reencaminha', async () => {
    const { app, registarAlerta } = montar();
    const res = await request(app).post(CAMINHO_WEBHOOK).set('X-Signature', assinar(T, 'outro')).send(CORPO);
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ codigo: 'ASSINATURA_INVALIDA', mensagem: 'Assinatura inválida.' });
    expect(registarAlerta).not.toHaveBeenCalled();
  });

  it('assinatura velha: 401 (não se pode repetir um pedido antigo)', async () => {
    const { app } = montar();
    const res = await request(app).post(CAMINHO_WEBHOOK).set('X-Signature', assinar(String(AGORA / 1000 - 600))).send(CORPO);
    expect(res.status).toBe(401);
    expect(res.body.codigo).toBe('ASSINATURA_INVALIDA');
  });

  it('sem cabeçalho: 401', async () => {
    const res = await request(montar().app).post(CAMINHO_WEBHOOK).send(CORPO);
    expect(res.status).toBe(401);
    expect(res.body.codigo).toBe('ASSINATURA_INVALIDA');
  });

  it('sem segredo configurado: 503 WEBHOOK_INDISPONIVEL (mesmo com uma assinatura qualquer)', async () => {
    const { app, registarAlerta } = montar({ segredo: '' });
    const res = await request(app).post(CAMINHO_WEBHOOK).set('X-Signature', assinar()).send(CORPO);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ codigo: 'WEBHOOK_INDISPONIVEL', mensagem: 'Webhook de alertas não configurado.' });
    expect(registarAlerta).not.toHaveBeenCalled();
  });

  it('a Weather SAPI falha depois do 202: a resposta já foi 202 e fica um error no log', async () => {
    const registarAlerta = vi.fn(async () => {
      throw Object.assign(new Error('x'), { causa: 'weather-sapi não respondeu' });
    });
    const { app, log } = montar({ registarAlerta });
    const res = await request(app).post(CAMINHO_WEBHOOK).set('X-Signature', assinar()).send(CORPO);
    expect(res.status).toBe(202);
    await vi.waitFor(() => expect(log.error).toHaveBeenCalledTimes(1));
    expect(log.error.mock.calls[0][0]).toEqual({ erro: 'weather-sapi não respondeu' });
  });

  it('o resto do /api/v1 continua a exigir o token', async () => {
    const res = await request(montar().app).post('/api/v1/webhooks/outro').set('X-Signature', assinar()).send(CORPO);
    expect(res.status).toBe(401);
    expect(res.body.codigo).toBe('NAO_AUTENTICADO');
  });

  it('GET no caminho do webhook não é o webhook (passa pela autenticação)', async () => {
    const res = await request(montar().app).get(CAMINHO_WEBHOOK);
    expect(res.body.codigo).toBe('NAO_AUTENTICADO');
  });
});

describe('config: WEATHER_ALERT_WEBHOOK_SECRET', () => {
  const BASE = {
    REDIS_URL: 'redis://r',
    RABBITMQ_URL: 'amqp://q',
    AUTH0_DOMAIN: 'login.garms.pt',
    AUTH0_AUDIENCE: 'https://api.garms.pt',
    ACCOUNT_PAPI_URL: 'http://a',
    WARDROBE_PAPI_URL: 'http://w',
    WARDROBE_SAPI_URL: 'http://ws',
    WEATHER_SAPI_URL: 'http://we',
    INTERNAL_API_KEY: 'k',
  };

  it('é opcional (vazio = sem segredo)', () => {
    expect(lerConfig(BASE).segredoWebhookAlertas).toBeUndefined();
    expect(lerConfig({ ...BASE, WEATHER_ALERT_WEBHOOK_SECRET: '' }).segredoWebhookAlertas).toBeUndefined();
    expect(lerConfig({ ...BASE, WEATHER_ALERT_WEBHOOK_SECRET: 's' }).segredoWebhookAlertas).toBe('s');
  });
});

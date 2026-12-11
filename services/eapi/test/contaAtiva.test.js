// SCRUM-49: a cache do Redis nao concede acesso a contas com eliminacao pendente.
import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { criarLogger, servicoIndisponivel, tratarErros } from '@garms/common';
import { criarProtecaoContaAtiva } from '../src/contaAtiva.js';
import { resolverUtilizador } from '../src/utilizador.js';

const logger = criarLogger({ servico: 'eapi', nivel: 'silent' });
const payload = {
  sub: 'auth0|teste7',
  'https://garms/email': 'teste7@garms.pt',
  'https://garms/name': 'Teste Sete',
};

function preparar({ emCache = 7, conta = { idUtilizador: 7 }, erroConsulta, erroCache } = {}) {
  const cache = {
    obter: vi.fn(async () => emCache),
    guardar: vi.fn(async () => {}),
    apagar: vi.fn(async () => {
      if (erroCache) throw erroCache;
    }),
  };
  const accountPapi = {
    resolverConta: vi.fn(async () => 7),
    obterConta: vi.fn(async () => {
      if (erroConsulta) throw erroConsulta;
      return conta;
    }),
  };
  const protecao = criarProtecaoContaAtiva({ accountPapi, cache });
  const atender = vi.fn((req, res) => res.json({ idUtilizador: req.idUtilizador }));
  const app = express();
  app.get('/api/v1/privado',
    (req, res, next) => { req.auth = { payload }; next(); },
    resolverUtilizador({ cache, accountPapi }),
    protecao.middleware,
    atender,
  );
  app.use(tratarErros(logger));
  return { app, cache, accountPapi, protecao, atender };
}

describe('SCRUM-49: conta ativa antes das rotas da EAPI', () => {
  it('conta ativa em cache: permite acesso apos verificacao na Account PAPI', async () => {
    const { app, accountPapi, atender } = preparar();
    const resposta = await request(app).get('/api/v1/privado');
    expect(resposta.status).toBe(200);
    expect(resposta.body).toEqual({ idUtilizador: 7 });
    expect(accountPapi.obterConta).toHaveBeenCalledWith(7);
    expect(accountPapi.resolverConta).not.toHaveBeenCalled();
    expect(atender).toHaveBeenCalledOnce();
  });

  it('conta pendente com id em Redis: recusa 401 e remove a chave', async () => {
    const { app, cache, atender, accountPapi } = preparar({ conta: null });
    const resposta = await request(app).get('/api/v1/privado');
    expect(resposta.status).toBe(401);
    expect(resposta.body.codigo).toBe('NAO_AUTENTICADO');
    expect(accountPapi.obterConta).toHaveBeenCalledWith(7);
    expect(cache.apagar).toHaveBeenCalledWith('auth0|teste7');
    expect(atender).not.toHaveBeenCalled();
  });

  it('sem cache: resolve id, mas nao autoriza uma conta que entretanto ficou pendente', async () => {
    const { app, cache, accountPapi, atender } = preparar({ emCache: null, conta: null });
    const resposta = await request(app).get('/api/v1/privado');
    expect(resposta.status).toBe(401);
    expect(accountPapi.resolverConta).toHaveBeenCalledOnce();
    expect(cache.guardar).toHaveBeenCalledWith('auth0|teste7', 7);
    expect(cache.apagar).toHaveBeenCalledWith('auth0|teste7');
    expect(atender).not.toHaveBeenCalled();
  });

  it('Account PAPI indisponivel: recusa 503, sem confiar na cache', async () => {
    const { app, cache, atender } = preparar({ erroConsulta: servicoIndisponivel() });
    const resposta = await request(app).get('/api/v1/privado');
    expect(resposta.status).toBe(503);
    expect(cache.apagar).not.toHaveBeenCalled();
    expect(atender).not.toHaveBeenCalled();
  });

  it('resposta com id errado: recusa 503 sem invalidar outra identidade', async () => {
    const { app, cache, atender } = preparar({ conta: { idUtilizador: 99 } });
    const resposta = await request(app).get('/api/v1/privado');
    expect(resposta.status).toBe(503);
    expect(cache.apagar).not.toHaveBeenCalled();
    expect(atender).not.toHaveBeenCalled();
  });

  it('Redis indisponivel durante a invalidacao: recusa 401 na mesma', async () => {
    const { app, atender } = preparar({ conta: null, erroCache: new Error('Redis indisponivel') });
    const resposta = await request(app).get('/api/v1/privado');
    expect(resposta.status).toBe(401);
    expect(atender).not.toHaveBeenCalled();
  });

  it('resposta inesperada da Account PAPI: nunca autoriza', async () => {
    const { app, atender } = preparar({ conta: {} });
    const resposta = await request(app).get('/api/v1/privado');
    expect(resposta.status).toBe(503);
    expect(atender).not.toHaveBeenCalled();
  });

  it('validador reutilizado no handshake WebSocket: aceita ativa, recusa pendente', async () => {
    const ativa = preparar();
    await expect(ativa.protecao.verificar({ idUtilizador: 7, authSub: payload.sub })).resolves.toBe(7);
    const pendente = preparar({ conta: null });
    await expect(pendente.protecao.verificar({ idUtilizador: 7, authSub: payload.sub })).rejects.toMatchObject({
      estado: 401,
      codigo: 'NAO_AUTENTICADO',
    });
    expect(pendente.cache.apagar).toHaveBeenCalledWith(payload.sub);
  });

  it('validador nao admite identidade ou id ausentes', async () => {
    const { protecao, accountPapi } = preparar();
    await expect(protecao.verificar({ idUtilizador: 7, authSub: '' })).rejects.toMatchObject({ estado: 401 });
    await expect(protecao.verificar({ idUtilizador: 0, authSub: payload.sub })).rejects.toMatchObject({ estado: 401 });
    expect(accountPapi.obterConta).not.toHaveBeenCalled();
  });

  it('dependencias em falta: falha no arranque, nao desliga a protecao silenciosamente', () => {
    expect(() => criarProtecaoContaAtiva({ accountPapi: {}, cache: {} })).toThrow(/dependencias/);
  });
});

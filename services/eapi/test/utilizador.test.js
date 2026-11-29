// ACC-01: sub do token → idUtilizador (cache no Redis, senão Account PAPI POST /accounts).
import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { ErroApi, criarLogger, servicoIndisponivel, tratarErros } from '@garms/common';
import {
  contaDoToken,
  criarCacheUtilizadores,
  resolverUtilizador,
  TTL_UTILIZADOR_SEGUNDOS,
} from '../src/utilizador.js';

const logger = criarLogger({ servico: 'eapi', nivel: 'silent' });

const PAYLOAD = {
  sub: 'auth0|teste1',
  'https://garms/email': 'teste1@garms.pt',
  'https://garms/name': 'Teste Um',
};

function cacheEmMemoria(inicial = {}) {
  const dados = new Map(Object.entries(inicial));
  return {
    dados,
    obter: vi.fn(async (sub) => dados.get(sub) ?? null),
    guardar: vi.fn(async (sub, id) => dados.set(sub, id)),
  };
}

// App mínima: um "validarToken" falso põe o payload em req.auth, como a biblioteca faz
function appCom({ cache, accountPapi, payload = PAYLOAD }) {
  const app = express();
  app.get(
    '/eu',
    (req, res, next) => {
      req.auth = { payload };
      next();
    },
    resolverUtilizador({ cache, accountPapi }),
    (req, res) => res.json({ idUtilizador: req.idUtilizador }),
  );
  app.use(tratarErros(logger));
  return app;
}

describe('ACC-01: resolverUtilizador', () => {
  it('com o sub em cache, não chama a Account PAPI', async () => {
    const cache = cacheEmMemoria({ 'auth0|teste1': 7 });
    const accountPapi = { resolverConta: vi.fn() };
    const res = await request(appCom({ cache, accountPapi })).get('/eu');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ idUtilizador: 7 });
    expect(accountPapi.resolverConta).not.toHaveBeenCalled();
  });

  it('primeiro pedido: cria ou obtém a conta na Account PAPI e guarda na cache', async () => {
    const cache = cacheEmMemoria();
    const accountPapi = { resolverConta: vi.fn(async () => 42) };
    const res = await request(appCom({ cache, accountPapi })).get('/eu');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ idUtilizador: 42 });
    expect(accountPapi.resolverConta).toHaveBeenCalledWith({
      authSub: 'auth0|teste1',
      nome: 'Teste Um',
      email: 'teste1@garms.pt',
    });
    expect(cache.dados.get('auth0|teste1')).toBe(42);
  });

  it('409 EMAIL_JA_REGISTADO da Account PAPI passa para a app e não fica em cache', async () => {
    const cache = cacheEmMemoria();
    const accountPapi = {
      resolverConta: vi.fn(async () => {
        throw new ErroApi(409, 'EMAIL_JA_REGISTADO', 'Já existe uma conta com este email.');
      }),
    };
    const res = await request(appCom({ cache, accountPapi })).get('/eu');
    expect(res.status).toBe(409);
    expect(res.body.codigo).toBe('EMAIL_JA_REGISTADO');
    expect(cache.guardar).not.toHaveBeenCalled();
  });

  it('Account PAPI em baixo: 503 no formato Erro', async () => {
    const accountPapi = { resolverConta: vi.fn(async () => Promise.reject(servicoIndisponivel())) };
    const res = await request(appCom({ cache: cacheEmMemoria(), accountPapi })).get('/eu');
    expect(res.status).toBe(503);
    expect(res.body.codigo).toBe('SERVICO_INDISPONIVEL');
  });

  it('token sem a claim de email (Action post-login em falta): 401', async () => {
    const accountPapi = { resolverConta: vi.fn() };
    const payload = { sub: 'auth0|x' };
    const res = await request(appCom({ cache: cacheEmMemoria(), accountPapi, payload })).get('/eu');
    expect(res.status).toBe(401);
    expect(res.body.codigo).toBe('NAO_AUTENTICADO');
    expect(accountPapi.resolverConta).not.toHaveBeenCalled();
  });
});

describe('ACC-01: contaDoToken', () => {
  it('sem nome, usa a parte do email antes do @', () => {
    expect(contaDoToken({ ...PAYLOAD, 'https://garms/name': undefined }).nome).toBe('teste1');
    expect(contaDoToken({ ...PAYLOAD, 'https://garms/name': '   ' }).nome).toBe('teste1');
  });

  it('corta o nome aos 45 caracteres (limite do contrato)', () => {
    expect(contaDoToken({ ...PAYLOAD, 'https://garms/name': 'x'.repeat(60) }).nome).toHaveLength(45);
  });

  it('sem sub ou com um email inválido, não há conta', () => {
    expect(contaDoToken({ ...PAYLOAD, sub: undefined })).toBeNull();
    expect(contaDoToken({ ...PAYLOAD, 'https://garms/email': 'nao-e-email' })).toBeNull();
  });
});

describe('ACC-01: criarCacheUtilizadores (Redis)', () => {
  function redisFalso({ isReady = true, falha = false } = {}) {
    const dados = new Map();
    return {
      isReady,
      dados,
      get: vi.fn(async (k) => {
        if (falha) throw new Error('ligação perdida');
        return dados.get(k) ?? null;
      }),
      set: vi.fn(async (k, v, opcoes) => {
        if (falha) throw new Error('ligação perdida');
        dados.set(k, { v, opcoes });
      }),
      del: vi.fn(async (k) => {
        if (falha) throw new Error('ligação perdida');
        dados.delete(k);
      }),
    };
  }

  it('apagar: remove a chave com o prefixo (conta que já não existe)', async () => {
    const redis = redisFalso();
    const cache = criarCacheUtilizadores(redis);
    await cache.guardar('auth0|teste1', 7);
    await cache.apagar('auth0|teste1');
    expect(redis.del).toHaveBeenCalledWith('eapi:utilizador:auth0|teste1');
    expect(redis.dados.size).toBe(0);
  });

  it('guarda com prefixo e TTL de algumas horas, e lê de volta', async () => {
    const redis = redisFalso();
    redis.get.mockImplementation(async (k) => redis.dados.get(k)?.v ?? null);
    const cache = criarCacheUtilizadores(redis);
    await cache.guardar('auth0|teste1', 7);
    expect(redis.set).toHaveBeenCalledWith('eapi:utilizador:auth0|teste1', '7', { EX: TTL_UTILIZADOR_SEGUNDOS });
    expect(await cache.obter('auth0|teste1')).toBe(7);
    expect(TTL_UTILIZADOR_SEGUNDOS).toBe(6 * 3600);
  });

  it('Redis desligado ou com erros: não rebenta, só não há cache', async () => {
    for (const redis of [redisFalso({ isReady: false }), redisFalso({ falha: true })]) {
      const cache = criarCacheUtilizadores(redis, { logger });
      expect(await cache.obter('auth0|teste1')).toBeNull();
      await expect(cache.guardar('auth0|teste1', 7)).resolves.toBeUndefined();
      await expect(cache.apagar('auth0|teste1')).resolves.toBeUndefined();
    }
  });

  it('ignora valores estragados na cache', async () => {
    const redis = redisFalso();
    redis.get.mockResolvedValue('abc');
    expect(await criarCacheUtilizadores(redis).obter('auth0|teste1')).toBeNull();
  });
});

// GET /api/v1/me (ACC-01, ACC-04) pela app inteira (supertest), com PAPIs falsas.
// A autenticação falsa faz o mesmo que a verdadeira: põe o payload do token e o idUtilizador no pedido.
import { Writable } from 'node:stream';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { criarLogger, servicoIndisponivel } from '@garms/common';
import { criarApp } from '../src/app.js';
import { rotasMe } from '../src/rotas/me.js';

const CONTA = {
  idUtilizador: 7,
  nome: 'Teste Um',
  email: 'teste1@garms.pt',
  fotoPerfilUrl: null,
  dataCriado: '2026-11-29T10:00:00.000Z',
};
const CONTADORES = { pecas: 34, conjuntos: 9, usos: 51 };

function loggerEmMemoria() {
  const linhas = [];
  const destino = new Writable({
    write(pedaco, _c, feito) {
      linhas.push(JSON.parse(pedaco.toString()));
      feito();
    },
  });
  return { logger: criarLogger({ servico: 'eapi', nivel: 'debug', destino }), linhas };
}

function montar({ accountPapi, wardrobePapi, cache = { apagar: vi.fn(async () => {}) }, logger } = {}) {
  const log = logger ?? criarLogger({ servico: 'eapi', nivel: 'silent' });
  const autenticado = (req, res, next) => {
    req.auth = { payload: { sub: 'auth0|teste1' } };
    req.idUtilizador = 7;
    next();
  };
  const app = criarApp({ logger: log, autenticar: [autenticado], rotas: [rotasMe({ accountPapi, wardrobePapi, cache })] });
  return { app, cache };
}

const accountPapiCom = (conta = CONTA) => ({ obterConta: vi.fn(async () => conta) });
const wardrobePapiCom = (contadores = CONTADORES) => ({ obterContadores: vi.fn(async () => contadores) });
const falha = (erro) => vi.fn(async () => {
  throw erro;
});

describe('GET /api/v1/me', () => {
  it('200: a Conta com os contadores (schema Me), pedidos ao utilizador autenticado', async () => {
    const accountPapi = accountPapiCom();
    const wardrobePapi = wardrobePapiCom();
    const res = await request(montar({ accountPapi, wardrobePapi }).app).get('/api/v1/me');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ...CONTA, contadores: CONTADORES });
    expect(accountPapi.obterConta).toHaveBeenCalledWith(7);
    expect(wardrobePapi.obterContadores).toHaveBeenCalledWith(7);
  });

  it('as duas PAPIs são chamadas ao mesmo tempo (não uma depois da outra)', async () => {
    const ordem = [];
    const devagar = (nome, valor) => async () => {
      ordem.push(`início ${nome}`);
      await new Promise((r) => setTimeout(r, 50));
      ordem.push(`fim ${nome}`);
      return valor;
    };
    const accountPapi = { obterConta: devagar('conta', CONTA) };
    const wardrobePapi = { obterContadores: devagar('contadores', CONTADORES) };
    await request(montar({ accountPapi, wardrobePapi }).app).get('/api/v1/me');
    expect(ordem.slice(0, 2)).toEqual(['início conta', 'início contadores']);
  });

  it('Wardrobe PAPI indisponível: 200 com contadores null e um aviso no log com a causa', async () => {
    const { logger, linhas } = loggerEmMemoria();
    const erro = servicoIndisponivel();
    erro.causa = 'wardrobe-papi não respondeu a GET /summary: fetch failed';
    const wardrobePapi = { obterContadores: falha(erro) };
    const res = await request(montar({ accountPapi: accountPapiCom(), wardrobePapi, logger }).app).get('/api/v1/me');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ...CONTA, contadores: null });
    const aviso = linhas.find((l) => l.msg === 'GET /me sem contadores: Wardrobe PAPI indisponível');
    expect(aviso).toMatchObject({ level: 'warn', causa: erro.causa });
  });

  it('a conta já não existe (404 da Account PAPI): limpa a cache do sub e responde 401', async () => {
    const { app, cache } = montar({ accountPapi: accountPapiCom(null), wardrobePapi: wardrobePapiCom() });
    const res = await request(app).get('/api/v1/me');
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ codigo: 'NAO_AUTENTICADO', mensagem: 'A sua conta já não existe. Inicie sessão outra vez.' });
    expect(cache.apagar).toHaveBeenCalledWith('auth0|teste1');
  });

  it('Account PAPI indisponível: 503 (sem a conta não há /me), mesmo com os contadores', async () => {
    const accountPapi = { obterConta: falha(servicoIndisponivel('Não foi possível carregar a conta. Tente daqui a pouco.')) };
    const res = await request(montar({ accountPapi, wardrobePapi: wardrobePapiCom() }).app).get('/api/v1/me');
    expect(res.status).toBe(503);
    expect(res.body).toEqual({
      codigo: 'SERVICO_INDISPONIVEL',
      mensagem: 'Não foi possível carregar a conta. Tente daqui a pouco.',
    });
  });

  it('um erro da Wardrobe PAPI que não é 503 (um bug) não se esconde: 500', async () => {
    const wardrobePapi = { obterContadores: falha(new Error('idUtilizador inválido para X-User-Id: undefined')) };
    const res = await request(montar({ accountPapi: accountPapiCom(), wardrobePapi }).app).get('/api/v1/me');
    expect(res.status).toBe(500);
    expect(res.body.codigo).toBe('ERRO_INTERNO');
  });
});

describe('GET /api/v1/me/export (PER-07)', () => {
  const PREFERENCIAS = { estilos: ['casual'], priorizarFavorito: true, localizacaoAtiva: false, cidade: 'Ponta Delgada' };
  const GUARDA_ROUPA = { pecas: [{ idPeca: 42 }], conjuntos: [{ idConjunto: 9 }], historico: [], eventos: [] };

  function montarExportacao({ conta = CONTA, preferencias = PREFERENCIAS, exportar } = {}) {
    const accountPapi = { obterConta: vi.fn(async () => conta), obterPreferencias: vi.fn(async () => preferencias) };
    const wardrobePapi = { exportar: exportar ?? vi.fn(async () => GUARDA_ROUPA) };
    return { accountPapi, wardrobePapi, ...montar({ accountPapi, wardrobePapi }) };
  }

  it('200: conta, preferências e guarda-roupa do utilizador autenticado, como ficheiro a descarregar', async () => {
    const { app, accountPapi, wardrobePapi } = montarExportacao();
    const res = await request(app).get('/api/v1/me/export');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ conta: CONTA, preferencias: PREFERENCIAS, ...GUARDA_ROUPA });
    expect(res.headers['content-disposition']).toBe('attachment; filename="digital-wardrobe-7.json"');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(accountPapi.obterConta).toHaveBeenCalledWith(7);
    expect(accountPapi.obterPreferencias).toHaveBeenCalledWith(7);
    expect(wardrobePapi.exportar).toHaveBeenCalledWith(7);
  });

  it('Wardrobe PAPI indisponível: 503 (não se entrega uma exportação incompleta)', async () => {
    const { app } = montarExportacao({ exportar: falha(servicoIndisponivel()) });
    const res = await request(app).get('/api/v1/me/export');
    expect(res.status).toBe(503);
  });

  it('a conta já não existe: limpa a cache do sub e responde 401', async () => {
    const { app, cache } = montarExportacao({ conta: null });
    const res = await request(app).get('/api/v1/me/export');
    expect(res.status).toBe(401);
    expect(cache.apagar).toHaveBeenCalledWith('auth0|teste1');
  });
});
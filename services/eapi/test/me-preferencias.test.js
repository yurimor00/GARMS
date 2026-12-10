// SCRUM-124: PATCH /me, GET/PUT /me/preferences e PUT /me/notifications (e SCRUM-126: PUT /me/location) pela app inteira (supertest),
// com PAPIs falsas. A autenticação falsa põe o payload do token e o idUtilizador no pedido, como a verdadeira.
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { ErroApi, criarLogger, servicoIndisponivel } from '@garms/common';
import { criarApp } from '../src/app.js';
import { rotasMe } from '../src/rotas/me.js';

const CONTA = {
  idUtilizador: 7,
  nome: 'Sara F.',
  email: 'teste1@garms.pt',
  fotoPerfilUrl: null,
  dataCriado: '2026-11-29T10:00:00.000Z',
};
const ESTILO = { estilos: ['casual', 'boho'], priorizarFavorito: true, evitarRepeticao: false, aprenderComUso: true };
// O que a Account PAPI devolve: inclui as coordenadas
const PREFS = {
  ...ESTILO,
  localizacaoAtiva: false,
  cidade: 'Ponta Delgada',
  latitude: 37.74,
  longitude: -25.67,
  notificacoesAtivas: true,
  lembretesEventosAtivos: false,
};
const FAVORITOS = { pecas: 6, conjuntos: 2 };
// PreferenciasVista (openapi.yaml): sem latitude nem longitude
const VISTA = {
  ...ESTILO,
  localizacaoAtiva: false,
  cidade: 'Ponta Delgada',
  notificacoesAtivas: true,
  lembretesEventosAtivos: false,
  favoritos: FAVORITOS,
};

const falha = (erro) =>
  vi.fn(async () => {
    throw erro;
  });

function montar({ accountPapi: a = {}, wardrobePapi: w = {} } = {}) {
  const accountPapi = {
    obterConta: vi.fn(async () => CONTA),
    alterarConta: vi.fn(async () => CONTA),
    obterPreferencias: vi.fn(async () => PREFS),
    guardarPreferencias: vi.fn(async (_id, dados) => dados),
    alterarNotificacoes: vi.fn(async (_id, dados) => ({
      notificacoesAtivas: PREFS.notificacoesAtivas,
      lembretesEventosAtivos: PREFS.lembretesEventosAtivos,
      ...dados,
    })),
    guardarLocalizacao: vi.fn(async (_id, dados) => ({ latitude: null, longitude: null, cidade: null, ...dados })),
    ...a,
  };
  const wardrobePapi = {
    obterContadores: vi.fn(async () => ({ pecas: 0, conjuntos: 0, usos: 0 })),
    obterResumoFavoritos: vi.fn(async () => FAVORITOS),
    ...w,
  };
  const cache = { apagar: vi.fn(async () => {}) };
  const autenticado = (req, _res, next) => {
    req.auth = { payload: { sub: 'auth0|teste1' } };
    req.idUtilizador = 7;
    next();
  };
  const logger = criarLogger({ servico: 'eapi', nivel: 'silent' });
  const app = criarApp({ logger, autenticar: [autenticado], rotas: [rotasMe({ accountPapi, wardrobePapi, cache })] });
  return { app, accountPapi, wardrobePapi, cache };
}

const SEM_CONTA = { codigo: 'NAO_AUTENTICADO', mensagem: 'A sua conta já não existe. Inicie sessão outra vez.' };

describe('PATCH /api/v1/me (PER-01)', () => {
  it('200 com a Conta; o corpo segue para a Account PAPI em nome do utilizador autenticado', async () => {
    const { app, accountPapi } = montar();
    const res = await request(app).patch('/api/v1/me').send({ nome: 'Sara F.' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual(CONTA);
    expect(accountPapi.alterarConta).toHaveBeenCalledWith(7, { nome: 'Sara F.' });
  });

  it('422 da Account PAPI passa para a app com os campos', async () => {
    const erro = new ErroApi(422, 'VALIDACAO', 'Há campos inválidos.', [{ campo: 'nome', erro: 'máximo 45 caracteres' }]);
    const { app } = montar({ accountPapi: { alterarConta: falha(erro) } });
    const res = await request(app).patch('/api/v1/me').send({ nome: 'a'.repeat(46) });
    expect(res.status).toBe(422);
    expect(res.body).toEqual({
      codigo: 'VALIDACAO',
      mensagem: 'Há campos inválidos.',
      campos: [{ campo: 'nome', erro: 'máximo 45 caracteres' }],
    });
  });

  it('a conta já não existe: limpa a cache do sub e responde 401 (como o GET /me)', async () => {
    const { app, cache } = montar({ accountPapi: { alterarConta: vi.fn(async () => null) } });
    const res = await request(app).patch('/api/v1/me').send({ nome: 'X' });
    expect(res.status).toBe(401);
    expect(res.body).toEqual(SEM_CONTA);
    expect(cache.apagar).toHaveBeenCalledWith('auth0|teste1');
  });

  it('503 se a Account PAPI falhar', async () => {
    const { app } = montar({ accountPapi: { alterarConta: falha(servicoIndisponivel()) } });
    expect((await request(app).patch('/api/v1/me').send({ nome: 'X' })).status).toBe(503);
  });
});

describe('GET /api/v1/me/preferences (PER-04)', () => {
  it('200 com a PreferenciasVista: junta os favoritos e corta as coordenadas', async () => {
    const { app, accountPapi, wardrobePapi } = montar();
    const res = await request(app).get('/api/v1/me/preferences');
    expect(res.status).toBe(200);
    expect(res.body).toEqual(VISTA);
    expect(res.body).not.toHaveProperty('latitude');
    expect(res.body).not.toHaveProperty('longitude');
    expect(accountPapi.obterPreferencias).toHaveBeenCalledWith(7);
    expect(wardrobePapi.obterResumoFavoritos).toHaveBeenCalledWith(7);
  });

  it('as duas PAPIs são chamadas ao mesmo tempo', async () => {
    const ordem = [];
    const devagar = (nome, valor) => async () => {
      ordem.push(`início ${nome}`);
      await new Promise((r) => setTimeout(r, 30));
      return valor;
    };
    const { app } = montar({
      accountPapi: { obterPreferencias: devagar('preferências', PREFS) },
      wardrobePapi: { obterResumoFavoritos: devagar('favoritos', FAVORITOS) },
    });
    await request(app).get('/api/v1/me/preferences');
    expect(ordem).toEqual(['início preferências', 'início favoritos']);
  });

  it('Wardrobe PAPI indisponível: 200 com favoritos null (regra 7)', async () => {
    const { app } = montar({ wardrobePapi: { obterResumoFavoritos: falha(servicoIndisponivel()) } });
    const res = await request(app).get('/api/v1/me/preferences');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ...VISTA, favoritos: null });
  });

  it('um erro da Wardrobe PAPI que não é 503 (um bug) não se esconde: 500', async () => {
    const { app } = montar({ wardrobePapi: { obterResumoFavoritos: falha(new Error('bug')) } });
    expect((await request(app).get('/api/v1/me/preferences')).status).toBe(500);
  });

  it('a conta já não existe: limpa a cache e responde 401', async () => {
    const { app, cache } = montar({ accountPapi: { obterPreferencias: vi.fn(async () => null) } });
    const res = await request(app).get('/api/v1/me/preferences');
    expect(res.status).toBe(401);
    expect(cache.apagar).toHaveBeenCalledWith('auth0|teste1');
  });

  it('503 se a Account PAPI falhar (sem preferências não há página)', async () => {
    const { app } = montar({ accountPapi: { obterPreferencias: falha(servicoIndisponivel()) } });
    expect((await request(app).get('/api/v1/me/preferences')).status).toBe(503);
  });
});

describe('PUT /api/v1/me/preferences (PER-05)', () => {
  it('200 com as PreferenciasEstilo', async () => {
    const { app, accountPapi } = montar();
    const res = await request(app).put('/api/v1/me/preferences').send(ESTILO);
    expect(res.status).toBe(200);
    expect(res.body).toEqual(ESTILO);
    expect(accountPapi.guardarPreferencias).toHaveBeenCalledWith(7, ESTILO);
  });

  it('422 (ex.: mais de 3 estilos) passa para a app', async () => {
    const erro = new ErroApi(422, 'VALIDACAO', 'Há campos inválidos.', [{ campo: 'estilos', erro: 'máximo 3' }]);
    const { app } = montar({ accountPapi: { guardarPreferencias: falha(erro) } });
    const res = await request(app).put('/api/v1/me/preferences').send({ ...ESTILO, estilos: ['a', 'b', 'c', 'd'] });
    expect(res.status).toBe(422);
    expect(res.body.campos).toEqual([{ campo: 'estilos', erro: 'máximo 3' }]);
  });

  it('a conta já não existe: 401', async () => {
    const { app } = montar({ accountPapi: { guardarPreferencias: vi.fn(async () => null) } });
    expect((await request(app).put('/api/v1/me/preferences').send(ESTILO)).status).toBe(401);
  });

  it('503 se a Account PAPI falhar', async () => {
    const { app } = montar({ accountPapi: { guardarPreferencias: falha(servicoIndisponivel()) } });
    expect((await request(app).put('/api/v1/me/preferences').send(ESTILO)).status).toBe(503);
  });
});

describe('PUT /api/v1/me/notifications (PER-06)', () => {
  it('SCRUM-97: desliga os alertas meteorológicos sem alterar os lembretes', async () => {
    const { app, accountPapi } = montar();

    const res = await request(app)
      .put('/api/v1/me/notifications')
      .send({ notificacoesAtivas: false });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      notificacoesAtivas: false,
      lembretesEventosAtivos: false,
    });

    expect(accountPapi.alterarNotificacoes).toHaveBeenCalledWith(
      7,
      { notificacoesAtivas: false }
    );
  });

  it('SCRUM-97: ativa os lembretes sem alterar os alertas meteorológicos', async () => {
    const { app, accountPapi } = montar();

    const res = await request(app)
      .put('/api/v1/me/notifications')
      .send({ lembretesEventosAtivos: true });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      notificacoesAtivas: true,
      lembretesEventosAtivos: true,
    });

    expect(accountPapi.alterarNotificacoes).toHaveBeenCalledWith(
      7,
      { lembretesEventosAtivos: true }
    );
  });


  it('422 da Account PAPI (valor que não é booleano) passa para a app', async () => {
    const erro = new ErroApi(422, 'VALIDACAO', 'Há campos inválidos.', [
      { campo: 'notificacoesAtivas', erro: 'tem de ser true ou false' },
    ]);
    const { app } = montar({ accountPapi: { alterarNotificacoes: falha(erro) } });
    const res = await request(app).put('/api/v1/me/notifications').send({ notificacoesAtivas: 'sim' });
    expect(res.status).toBe(422);
    expect(res.body.campos).toEqual([{ campo: 'notificacoesAtivas', erro: 'tem de ser true ou false' }]);
  });

  it('a conta já não existe: 401', async () => {
    const { app } = montar({ accountPapi: { alterarNotificacoes: vi.fn(async () => null) } });
    expect((await request(app).put('/api/v1/me/notifications').send({ notificacoesAtivas: true })).status).toBe(401);
  });

  it('503 se a Account PAPI falhar', async () => {
    const { app } = montar({ accountPapi: { alterarNotificacoes: falha(servicoIndisponivel()) } });
    expect((await request(app).put('/api/v1/me/notifications').send({ notificacoesAtivas: true })).status).toBe(503);
  });
});

describe('PUT /api/v1/me/location (SUG-05)', () => {
  const GPS = { localizacaoAtiva: true, latitude: 37.74123, longitude: -25.66789 };

  it('200 com a LocalizacaoGuardada: só localizacaoAtiva e cidade, nunca as coordenadas (NFR-05)', async () => {
    const { app, accountPapi } = montar({
      accountPapi: {
        guardarLocalizacao: vi.fn(async () => ({ localizacaoAtiva: true, cidade: null, latitude: 37.74, longitude: -25.67 })),
      },
    });
    const res = await request(app).put('/api/v1/me/location').send(GPS);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ localizacaoAtiva: true, cidade: null });
    expect(accountPapi.guardarLocalizacao).toHaveBeenCalledWith(7, GPS);
  });

  it('422 da Account PAPI (ex.: GPS sem coordenadas) passa para a app', async () => {
    const erro = new ErroApi(422, 'VALIDACAO', 'Há campos inválidos.', [
      { campo: 'latitude', erro: 'obrigatória com localizacaoAtiva = true' },
    ]);
    const { app } = montar({ accountPapi: { guardarLocalizacao: falha(erro) } });
    const res = await request(app).put('/api/v1/me/location').send({ localizacaoAtiva: true });
    expect(res.status).toBe(422);
    expect(res.body.campos).toEqual([{ campo: 'latitude', erro: 'obrigatória com localizacaoAtiva = true' }]);
  });

  it('a conta já não existe: limpa a cache e responde 401', async () => {
    const { app, cache } = montar({ accountPapi: { guardarLocalizacao: vi.fn(async () => null) } });
    const res = await request(app).put('/api/v1/me/location').send(GPS);
    expect(res.status).toBe(401);
    expect(cache.apagar).toHaveBeenCalledWith('auth0|teste1');
  });

  it('503 se a Account PAPI falhar', async () => {
    const { app } = montar({ accountPapi: { guardarLocalizacao: falha(servicoIndisponivel()) } });
    expect((await request(app).put('/api/v1/me/location').send(GPS)).status).toBe(503);
  });
});

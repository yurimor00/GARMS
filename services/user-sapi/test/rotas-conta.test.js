// SCRUM-124: testes das rotas PATCH /users/{id} e /users/{id}/preferences da User SAPI, com
// repositórios falsos (sem MySQL). Códigos de estado e formatos de contracts/user-sapi.yaml 2.0.1.
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { criarLogger } from '@garms/common';
import { criarApp } from '../src/app.js';

const logger = criarLogger({ servico: 'user-sapi', nivel: 'silent' });
const CHAVE = 'chave-de-teste';

const SARA = {
  idUtilizador: 7,
  authSub: 'google-oauth2|123',
  nome: 'Sara F.',
  email: 'sara@exemplo.pt',
  fotoPerfil: null,
  dataCriado: '2026-10-01T10:00:00.000Z',
};

const PREFERENCIAS = {
  estilos: ['casual', 'boho'],
  priorizarFavorito: true,
  evitarRepeticao: false,
  aprenderComUso: true,
  localizacaoAtiva: false,
  cidade: 'Ponta Delgada',
  latitude: 37.74,
  longitude: -25.67,
  notificacoesAtivas: true,
  lembretesEventosAtivos: false,
};

const ESTILO = { estilos: ['casual', 'boho'], priorizarFavorito: true, evitarRepeticao: false, aprenderComUso: true };

function montar({ utilizadores: u = {}, preferencias: p = {} } = {}) {
  const utilizadores = {
    procurarPorAuthSub: vi.fn(async () => null),
    obterPorId: vi.fn(async () => null),
    criar: vi.fn(async () => SARA),
    alterar: vi.fn(async () => SARA),
    ...u,
  };
  const preferencias = {
    obter: vi.fn(async () => PREFERENCIAS),
    substituirEstilos: vi.fn(async (_id, dados) => dados),
    alterar: vi.fn(async () => PREFERENCIAS),
    ...p,
  };
  const app = criarApp({ logger, chaveInterna: CHAVE, utilizadores, preferencias });
  const pedir = (metodo, caminho) => request(app)[metodo](`/api/v1${caminho}`).set('X-Internal-Api-Key', CHAVE);
  return { utilizadores, preferencias, pedir, app };
}

describe('PATCH /users/{idUtilizador} (PER-01, PER-02)', () => {
  it('200 com o UtilizadorRegisto; só nome e fotoPerfil chegam ao repositório, nome sem espaços nas pontas', async () => {
    const { pedir, utilizadores } = montar();
    const res = await pedir('patch', '/users/7').send({ nome: '  Sara F. ', email: 'outro@x.pt', authSub: 'x' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual(SARA);
    expect(utilizadores.alterar).toHaveBeenCalledWith(7, { nome: 'Sara F.' });
  });

  it('aceita fotoPerfil com texto ou null', async () => {
    const { pedir, utilizadores } = montar();
    expect((await pedir('patch', '/users/7').send({ fotoPerfil: 'avatares/7.jpg' })).status).toBe(200);
    expect((await pedir('patch', '/users/7').send({ fotoPerfil: null })).status).toBe(200);
    expect(utilizadores.alterar.mock.calls).toEqual([
      [7, { fotoPerfil: 'avatares/7.jpg' }],
      [7, { fotoPerfil: null }],
    ]);
  });

  it('404 NAO_ENCONTRADO quando o utilizador não existe', async () => {
    const res = await montar({ utilizadores: { alterar: vi.fn(async () => null) } })
      .pedir('patch', '/users/999')
      .send({ nome: 'X' });
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ codigo: 'NAO_ENCONTRADO', mensagem: 'Recurso não encontrado.' });
  });

  it('422 com nome vazio, com mais de 45 caracteres, fotoPerfil inválida, ou sem nenhum campo', async () => {
    const { pedir, utilizadores } = montar();
    const casos = [
      [{ nome: '   ' }, 'nome'],
      [{ nome: 'a'.repeat(46) }, 'nome'],
      [{ nome: 5 }, 'nome'],
      [{ fotoPerfil: 'a'.repeat(256) }, 'fotoPerfil'],
      [{ fotoPerfil: 3 }, 'fotoPerfil'],
      [{}, 'corpo'],
      [{ email: 'so@email.pt' }, 'corpo'],
    ];
    for (const [corpo, campo] of casos) {
      const res = await pedir('patch', '/users/7').send(corpo);
      expect(res.status, JSON.stringify(corpo)).toBe(422);
      expect(res.body.codigo).toBe('VALIDACAO');
      expect(res.body.campos.map((c) => c.campo)).toContain(campo);
    }
    expect(utilizadores.alterar).not.toHaveBeenCalled();
  });

  it('nome com 45 caracteres exatos é aceite', async () => {
    expect((await montar().pedir('patch', '/users/7').send({ nome: 'a'.repeat(45) })).status).toBe(200);
  });

  it('422 quando o id não é um inteiro ≥ 1', async () => {
    const { pedir, utilizadores } = montar();
    for (const id of ['abc', '0', '7.5']) {
      expect((await pedir('patch', `/users/${id}`).send({ nome: 'X' })).status).toBe(422);
    }
    expect(utilizadores.alterar).not.toHaveBeenCalled();
  });

  it('401 sem a chave interna (regra 1)', async () => {
    const res = await request(montar().app).patch('/api/v1/users/7').send({ nome: 'X' });
    expect(res.status).toBe(401);
  });
});

describe('GET /users/{idUtilizador}/preferences (PER-04)', () => {
  it('200 com as PreferenciasUtilizador', async () => {
    const { pedir, preferencias } = montar();
    const res = await pedir('get', '/users/7/preferences');
    expect(res.status).toBe(200);
    expect(res.body).toEqual(PREFERENCIAS);
    expect(preferencias.obter).toHaveBeenCalledWith(7);
  });

  it('404 quando o utilizador não existe', async () => {
    const res = await montar({ preferencias: { obter: vi.fn(async () => null) } }).pedir('get', '/users/9/preferences');
    expect(res.status).toBe(404);
    expect(res.body.codigo).toBe('NAO_ENCONTRADO');
  });

  it('422 quando o id não é um inteiro ≥ 1', async () => {
    expect((await montar().pedir('get', '/users/abc/preferences')).status).toBe(422);
  });
});

describe('PUT /users/{idUtilizador}/preferences (PER-05)', () => {
  it('200 com as PreferenciasEstilo; campos a mais são ignorados', async () => {
    const { pedir, preferencias } = montar();
    const res = await pedir('put', '/users/7/preferences').send({ ...ESTILO, cidade: 'Lisboa' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual(ESTILO);
    expect(preferencias.substituirEstilos).toHaveBeenCalledWith(7, ESTILO);
  });

  it('aceita uma lista de estilos vazia e exatamente 3 estilos', async () => {
    const { pedir } = montar();
    expect((await pedir('put', '/users/7/preferences').send({ ...ESTILO, estilos: [] })).status).toBe(200);
    const tres = { ...ESTILO, estilos: ['casual', 'boho', 'classico'] };
    expect((await pedir('put', '/users/7/preferences').send(tres)).status).toBe(200);
  });

  it('404 quando o utilizador não existe', async () => {
    const res = await montar({ preferencias: { substituirEstilos: vi.fn(async () => null) } })
      .pedir('put', '/users/9/preferences')
      .send(ESTILO);
    expect(res.status).toBe(404);
  });

  it('422 com TODOS os campos inválidos de uma vez (não chega à BD)', async () => {
    const { pedir, preferencias } = montar();
    const res = await pedir('put', '/users/7/preferences').send({ estilos: ['casual', 'gotico'], evitarRepeticao: 'sim' });
    expect(res.status).toBe(422);
    expect(res.body.campos.map((c) => c.campo).sort()).toEqual(
      ['aprenderComUso', 'estilos', 'evitarRepeticao', 'priorizarFavorito'].sort(),
    );
    expect(preferencias.substituirEstilos).not.toHaveBeenCalled();
  });

  it('422 com mais de 3 estilos, repetidos ou que não são lista', async () => {
    const { pedir } = montar();
    for (const estilos of [['casual', 'boho', 'classico', 'elegante'], ['casual', 'casual'], 'casual', null]) {
      const res = await pedir('put', '/users/7/preferences').send({ ...ESTILO, estilos });
      expect(res.status, JSON.stringify(estilos)).toBe(422);
      expect(res.body.campos.map((c) => c.campo)).toEqual(['estilos']);
    }
  });
});

describe('PATCH /users/{idUtilizador}/preferences (PER-06, SUG-05)', () => {
  it('PER-06 200 com as PreferenciasUtilizador; só notificacoesAtivas chega ao repositório', async () => {
    const { pedir, preferencias } = montar();
    const res = await pedir('patch', '/users/7/preferences').send({ notificacoesAtivas: true, estilos: ['boho'] });
    expect(res.status).toBe(200);
    expect(res.body).toEqual(PREFERENCIAS);
    expect(preferencias.alterar).toHaveBeenCalledWith(7, { notificacoesAtivas: true });
  });

  it('SCRUM-97: valida e encaminha só a preferência de lembretes de eventos', async () => {
    const { pedir, preferencias } = montar();
    const res = await pedir('patch', '/users/7/preferences').send({ lembretesEventosAtivos: true });
    expect(res.status).toBe(200);
    expect(preferencias.alterar).toHaveBeenCalledWith(7, { lembretesEventosAtivos: true });
    const erro = await pedir('patch', '/users/7/preferences').send({ lembretesEventosAtivos: 'sim' });
    expect(erro.status).toBe(422);
    expect(erro.body.campos.map((c) => c.campo)).toEqual(['lembretesEventosAtivos']);
  });

  it('SUG-05 localização: cidade sem espaços nas pontas e coordenadas arredondadas a 2 casas (NFR-05)', async () => {
    const { pedir, preferencias } = montar();
    await pedir('patch', '/users/7/preferences').send({
      localizacaoAtiva: false,
      cidade: ' Ponta Delgada ',
      latitude: 37.741234,
      longitude: -25.668,
    });
    expect(preferencias.alterar).toHaveBeenCalledWith(7, {
      localizacaoAtiva: false,
      cidade: 'Ponta Delgada',
      latitude: 37.74,
      longitude: -25.67,
    });
  });

  it('aceita cidade, latitude e longitude a null', async () => {
    const { pedir, preferencias } = montar();
    const corpo = { localizacaoAtiva: true, cidade: null, latitude: null, longitude: null };
    expect((await pedir('patch', '/users/7/preferences').send(corpo)).status).toBe(200);
    expect(preferencias.alterar).toHaveBeenCalledWith(7, corpo);
  });

  it('404 quando o utilizador não existe', async () => {
    const res = await montar({ preferencias: { alterar: vi.fn(async () => null) } })
      .pedir('patch', '/users/9/preferences')
      .send({ notificacoesAtivas: false });
    expect(res.status).toBe(404);
  });

  it('422 com valores inválidos ou sem nenhum campo (não chega à BD)', async () => {
    const { pedir, preferencias } = montar();
    const casos = [
      [{ notificacoesAtivas: 'sim' }, 'notificacoesAtivas'],
      [{ localizacaoAtiva: 1 }, 'localizacaoAtiva'],
      [{ cidade: '  ' }, 'cidade'],
      [{ cidade: 'a'.repeat(46) }, 'cidade'],
      [{ latitude: 91 }, 'latitude'],
      [{ latitude: '37' }, 'latitude'],
      [{ longitude: -181 }, 'longitude'],
      [{}, 'corpo'],
      [{ estilos: ['casual'] }, 'corpo'],
    ];
    for (const [corpo, campo] of casos) {
      const res = await pedir('patch', '/users/7/preferences').send(corpo);
      expect(res.status, JSON.stringify(corpo)).toBe(422);
      expect(res.body.campos.map((c) => c.campo)).toContain(campo);
    }
    expect(preferencias.alterar).not.toHaveBeenCalled();
  });

  it('401 sem a chave interna (regra 1)', async () => {
    const res = await request(montar().app).patch('/api/v1/users/7/preferences').send({ notificacoesAtivas: true });
    expect(res.status).toBe(401);
  });
});

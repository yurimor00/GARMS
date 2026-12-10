// Cliente da User SAPI com um fetch falso: verifica o caminho pedido e o que cada estado HTTP dá.
// O transporte (chave interna, correlationId, timeout) já é testado no @garms/common.
import { describe, expect, it } from 'vitest';
import { criarClienteUserSapi } from '../src/userSapi.js';

const UTILIZADOR = {
  idUtilizador: 7,
  authSub: 'auth0|abc',
  nome: 'Sara Freire',
  email: 'sara@exemplo.pt',
  fotoPerfil: null,
  dataCriado: '2026-11-29T10:00:00.000Z',
};

/** fetch falso que responde sempre `estado` + `corpo` e guarda os pedidos. */
function clienteCom(estado, corpo) {
  const pedidos = [];
  const fetch = async (url, opcoes) => {
    pedidos.push({ url, metodo: opcoes.method, corpo: opcoes.body && JSON.parse(opcoes.body) });
    return new Response(corpo === undefined ? null : JSON.stringify(corpo), { status: estado });
  };
  const cliente = criarClienteUserSapi({ url: 'http://user-sapi:3001/api/v1', chaveInterna: 'x', fetch });
  return { cliente, pedidos };
}

const ERRO_503 = { estado: 503, codigo: 'SERVICO_INDISPONIVEL', causa: expect.stringContaining('user-sapi respondeu') };

describe('User SAPI: procurarPorAuthSub (GET /users?authSub=)', () => {
  it('200: devolve o utilizador', async () => {
    const { cliente, pedidos } = clienteCom(200, UTILIZADOR);
    expect(await cliente.procurarPorAuthSub('auth0|abc')).toEqual(UTILIZADOR);
    expect(pedidos[0]).toMatchObject({ metodo: 'GET', url: 'http://user-sapi:3001/api/v1/users?authSub=auth0%7Cabc' });
  });

  it('404: null (ainda não há conta)', async () => {
    const { cliente } = clienteCom(404, { codigo: 'NAO_ENCONTRADO', mensagem: 'x' });
    expect(await cliente.procurarPorAuthSub('auth0|abc')).toBeNull();
  });

  it.each([
    ['401 (chave interna errada)', 401, { codigo: 'NAO_AUTORIZADO', mensagem: 'x' }],
    ['422 (bug: authSub em falta)', 422, { codigo: 'VALIDACAO', mensagem: 'x' }],
    ['500', 500, { codigo: 'ERRO_INTERNO', mensagem: 'x' }],
    ['200 sem idUtilizador', 200, { nome: 'x' }],
  ])('%s: 503', async (_, estado, corpo) => {
    const { cliente } = clienteCom(estado, corpo);
    await expect(cliente.procurarPorAuthSub('auth0|abc')).rejects.toMatchObject(ERRO_503);
  });
});

describe('User SAPI: criar (POST /users)', () => {
  const DADOS = { authSub: 'auth0|abc', nome: 'Sara Freire', email: 'sara@exemplo.pt' };

  it('201: devolve o utilizador criado e envia só authSub, nome e email', async () => {
    const { cliente, pedidos } = clienteCom(201, UTILIZADOR);
    expect(await cliente.criar({ ...DADOS, extra: 'ignorado' })).toEqual(UTILIZADOR);
    expect(pedidos[0]).toMatchObject({ metodo: 'POST', url: 'http://user-sapi:3001/api/v1/users', corpo: DADOS });
  });

  it('409: null (authSub ou email já existem)', async () => {
    const { cliente } = clienteCom(409, { codigo: 'EMAIL_JA_REGISTADO', mensagem: 'x' });
    expect(await cliente.criar(DADOS)).toBeNull();
  });

  it.each([
    [422, { codigo: 'VALIDACAO', mensagem: 'x' }],
    [500, undefined],
    [200, UTILIZADOR], // o contrato diz 201
  ])('%i: 503', async (estado, corpo) => {
    const { cliente } = clienteCom(estado, corpo);
    await expect(cliente.criar(DADOS)).rejects.toMatchObject(ERRO_503);
  });
});

describe('User SAPI: obterPorId (GET /users/{idUtilizador})', () => {
  it('200: devolve o utilizador', async () => {
    const { cliente, pedidos } = clienteCom(200, UTILIZADOR);
    expect(await cliente.obterPorId(7)).toEqual(UTILIZADOR);
    expect(pedidos[0]).toMatchObject({ metodo: 'GET', url: 'http://user-sapi:3001/api/v1/users/7' });
  });

  it('404: null', async () => {
    const { cliente } = clienteCom(404, { codigo: 'NAO_ENCONTRADO', mensagem: 'x' });
    expect(await cliente.obterPorId(7)).toBeNull();
  });

  it('500: 503', async () => {
    const { cliente } = clienteCom(500, null);
    await expect(cliente.obterPorId(7)).rejects.toMatchObject(ERRO_503);
  });
});

// --- SCRUM-124 ---------------------------------------------------------------------------------

const PREFERENCIAS = {
  estilos: ['casual'],
  priorizarFavorito: true,
  evitarRepeticao: true,
  aprenderComUso: true,
  localizacaoAtiva: false,
  cidade: null,
  latitude: null,
  longitude: null,
  notificacoesAtivas: false,
  lembretesEventosAtivos: false,
};
const ESTILO = { estilos: ['casual'], priorizarFavorito: true, evitarRepeticao: false, aprenderComUso: true };

describe('User SAPI: alterar (PATCH /users/{idUtilizador}, PER-01)', () => {
  it('200: devolve o utilizador e envia só o nome', async () => {
    const { cliente, pedidos } = clienteCom(200, UTILIZADOR);
    expect(await cliente.alterar(7, { nome: 'Sara F.' })).toEqual(UTILIZADOR);
    expect(pedidos[0]).toMatchObject({
      metodo: 'PATCH',
      url: 'http://user-sapi:3001/api/v1/users/7',
      corpo: { nome: 'Sara F.' },
    });
  });

  it('404: null', async () => {
    const { cliente } = clienteCom(404, { codigo: 'NAO_ENCONTRADO', mensagem: 'x' });
    expect(await cliente.alterar(7, { nome: 'X' })).toBeNull();
  });

  it.each([[422], [500]])('%i: 503', async (estado) => {
    const { cliente } = clienteCom(estado, { codigo: 'X', mensagem: 'x' });
    await expect(cliente.alterar(7, { nome: 'X' })).rejects.toMatchObject(ERRO_503);
  });
});

describe('User SAPI: obterPreferencias (GET /users/{idUtilizador}/preferences, PER-04)', () => {
  it('200: devolve as preferências', async () => {
    const { cliente, pedidos } = clienteCom(200, PREFERENCIAS);
    expect(await cliente.obterPreferencias(7)).toEqual(PREFERENCIAS);
    expect(pedidos[0]).toMatchObject({ metodo: 'GET', url: 'http://user-sapi:3001/api/v1/users/7/preferences' });
  });

  it('404: null', async () => {
    const { cliente } = clienteCom(404, { codigo: 'NAO_ENCONTRADO', mensagem: 'x' });
    expect(await cliente.obterPreferencias(7)).toBeNull();
  });

  it.each([
    ['500', 500, { codigo: 'ERRO_INTERNO', mensagem: 'x' }],
    ['200 sem a lista de estilos', 200, { nome: 'x' }],
  ])('%s: 503', async (_, estado, corpo) => {
    const { cliente } = clienteCom(estado, corpo);
    await expect(cliente.obterPreferencias(7)).rejects.toMatchObject(ERRO_503);
  });
});

describe('User SAPI: substituirEstilos (PUT /users/{idUtilizador}/preferences, PER-05)', () => {
  it('200: devolve as PreferenciasEstilo e envia só os quatro campos', async () => {
    const { cliente, pedidos } = clienteCom(200, ESTILO);
    expect(await cliente.substituirEstilos(7, { ...ESTILO, cidade: 'x' })).toEqual(ESTILO);
    expect(pedidos[0]).toMatchObject({
      metodo: 'PUT',
      url: 'http://user-sapi:3001/api/v1/users/7/preferences',
      corpo: ESTILO,
    });
  });

  it('404: null', async () => {
    const { cliente } = clienteCom(404, { codigo: 'NAO_ENCONTRADO', mensagem: 'x' });
    expect(await cliente.substituirEstilos(7, ESTILO)).toBeNull();
  });

  it.each([
    ['422 (bug: a Account PAPI já validou)', 422, { codigo: 'VALIDACAO', mensagem: 'x' }],
    ['200 sem a lista de estilos', 200, {}],
  ])('%s: 503', async (_, estado, corpo) => {
    const { cliente } = clienteCom(estado, corpo);
    await expect(cliente.substituirEstilos(7, ESTILO)).rejects.toMatchObject(ERRO_503);
  });
});

describe('User SAPI: alterarPreferencias (PATCH /users/{idUtilizador}/preferences, PER-06)', () => {
  it('200: devolve as PreferenciasUtilizador e envia só os campos dados', async () => {
    const { cliente, pedidos } = clienteCom(200, PREFERENCIAS);
    expect(await cliente.alterarPreferencias(7, { notificacoesAtivas: true })).toEqual(PREFERENCIAS);
    expect(pedidos[0]).toMatchObject({
      metodo: 'PATCH',
      url: 'http://user-sapi:3001/api/v1/users/7/preferences',
      corpo: { notificacoesAtivas: true },
    });
  });

  it('404: null', async () => {
    const { cliente } = clienteCom(404, { codigo: 'NAO_ENCONTRADO', mensagem: 'x' });
    expect(await cliente.alterarPreferencias(7, { notificacoesAtivas: true })).toBeNull();
  });

  it('500: 503', async () => {
    const { cliente } = clienteCom(500, { codigo: 'ERRO_INTERNO', mensagem: 'x' });
    await expect(cliente.alterarPreferencias(7, { notificacoesAtivas: true })).rejects.toMatchObject(ERRO_503);
  });
});

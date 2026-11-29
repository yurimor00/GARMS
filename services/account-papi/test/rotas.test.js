// Rotas da Account PAPI pela app inteira (supertest), com uma User SAPI falsa em memória.
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { criarLogger, servicoIndisponivel } from '@garms/common';
import { criarApp } from '../src/app.js';
import { userSapiFalsa, utilizador } from './utils.js';

const logger = criarLogger({ servico: 'account-papi', nivel: 'silent' });
const CHAVE = 'chave-de-teste';
const DADOS = { authSub: 'auth0|novo', nome: 'Sara Freire', email: 'sara@exemplo.pt' };
const CAMPOS_CONTA = ['dataCriado', 'email', 'fotoPerfilUrl', 'idUtilizador', 'nome'];

function pedido(userSapi) {
  const app = criarApp({ logger, chaveInterna: CHAVE, userSapi });
  return {
    post: (caminho, corpo) => request(app).post(`/api/v1${caminho}`).set('X-Internal-Api-Key', CHAVE).send(corpo),
    get: (caminho) => request(app).get(`/api/v1${caminho}`).set('X-Internal-Api-Key', CHAVE),
  };
}

describe('POST /accounts (ACC-01)', () => {
  it('primeiro login: 201 com a Conta (sem authSub)', async () => {
    const res = await pedido(userSapiFalsa()).post('/accounts', DADOS);
    expect(res.status).toBe(201);
    expect(Object.keys(res.body).sort()).toEqual(CAMPOS_CONTA);
    expect(res.body).toMatchObject({ idUtilizador: 100, nome: 'Sara Freire', email: 'sara@exemplo.pt', fotoPerfilUrl: null });
  });

  it('a conta já existe: 200 com a mesma conta', async () => {
    const res = await pedido(userSapiFalsa([utilizador(7, DADOS.authSub)])).post('/accounts', DADOS);
    expect(res.status).toBe(200);
    expect(res.body.idUtilizador).toBe(7);
  });

  it('idempotente: o segundo pedido igual devolve 200 com o mesmo idUtilizador', async () => {
    const api = pedido(userSapiFalsa());
    const primeiro = await api.post('/accounts', DADOS);
    const segundo = await api.post('/accounts', DADOS);
    expect([primeiro.status, segundo.status]).toEqual([201, 200]);
    expect(segundo.body).toEqual(primeiro.body);
  });

  it('email de outra conta: 409 EMAIL_JA_REGISTADO no formato Erro', async () => {
    const userSapi = userSapiFalsa([utilizador(7, 'google-oauth2|123', { email: DADOS.email })]);
    const res = await pedido(userSapi).post('/accounts', DADOS);
    expect(res.status).toBe(409);
    expect(res.body).toEqual({
      codigo: 'EMAIL_JA_REGISTADO',
      mensagem: 'Já existe uma conta com este email. Entre com o método que usou da primeira vez.',
    });
  });

  it('tira os espaços nas pontas e ignora campos a mais', async () => {
    const userSapi = userSapiFalsa();
    await pedido(userSapi).post('/accounts', { authSub: ' auth0|novo ', nome: ' Sara ', email: 'sara@exemplo.pt', admin: true });
    expect(userSapi.chamadas.find(([nome]) => nome === 'criar')[1]).toEqual({
      authSub: 'auth0|novo',
      nome: 'Sara',
      email: 'sara@exemplo.pt',
    });
  });

  it('dados inválidos: 422 com todos os campos e sem chamar a User SAPI', async () => {
    const userSapi = userSapiFalsa();
    const res = await pedido(userSapi).post('/accounts', { authSub: 'x'.repeat(256), nome: 'x'.repeat(46), email: 'nao-e-email' });
    expect(res.status).toBe(422);
    expect(res.body.codigo).toBe('VALIDACAO');
    expect(res.body.campos).toEqual([
      { campo: 'authSub', erro: 'máximo 255 caracteres' },
      { campo: 'nome', erro: 'máximo 45 caracteres' },
      { campo: 'email', erro: 'formato inválido' },
    ]);
    expect(userSapi.chamadas).toEqual([]);
  });

  it.each([
    ['corpo vazio', {}],
    ['corpo que é uma lista', []],
    ['campos que não são texto', { authSub: 1, nome: null, email: ['a@b.pt'] }],
  ])('%s: 422 com os três campos obrigatórios', async (_, corpo) => {
    const res = await pedido(userSapiFalsa()).post('/accounts', corpo);
    expect(res.status).toBe(422);
    expect(res.body.campos.map((c) => c.campo)).toEqual(['authSub', 'nome', 'email']);
  });

  it('User SAPI indisponível: 503 SERVICO_INDISPONIVEL', async () => {
    const userSapi = userSapiFalsa();
    userSapi.procurarPorAuthSub = async () => {
      throw servicoIndisponivel();
    };
    const res = await pedido(userSapi).post('/accounts', DADOS);
    expect(res.status).toBe(503);
    expect(res.body.codigo).toBe('SERVICO_INDISPONIVEL');
  });
});

describe('GET /accounts/{idUtilizador} (ACC-04, PER-07)', () => {
  it('200 com a Conta (sem authSub, fotoPerfilUrl null)', async () => {
    const res = await pedido(userSapiFalsa([utilizador(7, 'auth0|abc', { fotoPerfil: 'avatares/7.jpg' })])).get('/accounts/7');
    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual(CAMPOS_CONTA);
    expect(res.body).toMatchObject({ idUtilizador: 7, fotoPerfilUrl: null });
  });

  it('não existe: 404 NAO_ENCONTRADO', async () => {
    const res = await pedido(userSapiFalsa()).get('/accounts/7');
    expect(res.status).toBe(404);
    expect(res.body.codigo).toBe('NAO_ENCONTRADO');
  });

  it.each(['abc', '0', '7.5', '1e3', '-1'])('id inválido "%s": 422 sem chamar a User SAPI', async (id) => {
    const userSapi = userSapiFalsa();
    const res = await pedido(userSapi).get(`/accounts/${id}`);
    expect(res.status).toBe(422);
    expect(res.body.campos).toEqual([{ campo: 'idUtilizador', erro: 'tem de ser um inteiro maior ou igual a 1' }]);
    expect(userSapi.chamadas).toEqual([]);
  });

  it('User SAPI indisponível: 503', async () => {
    const userSapi = userSapiFalsa();
    userSapi.obterPorId = async () => {
      throw servicoIndisponivel();
    };
    expect((await pedido(userSapi).get('/accounts/7')).status).toBe(503);
  });
});

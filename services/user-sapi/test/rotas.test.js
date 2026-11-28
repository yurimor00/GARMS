// Testes das rotas da User SAPI (passo 4 do SCRUM-105), com um repositório falso: sem MySQL.
// Verificam os códigos de estado e o formato das respostas de contracts/user-sapi.yaml 2.0.1.
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { criarLogger } from '@garms/common';
import { criarApp } from '../src/app.js';
import { emailJaRegistado } from '../src/utilizadores.js';

const logger = criarLogger({ servico: 'user-sapi', nivel: 'silent' });
const CHAVE = 'chave-de-teste';

const SARA = {
  idUtilizador: 7,
  authSub: 'google-oauth2|123',
  nome: 'Sara Freire',
  email: 'sara@exemplo.pt',
  fotoPerfil: null,
  dataCriado: '2026-10-01T10:00:00.000Z',
};

function montar(repo = {}) {
  const utilizadores = {
    procurarPorAuthSub: vi.fn(async () => null),
    obterPorId: vi.fn(async () => null),
    criar: vi.fn(async () => SARA),
    ...repo,
  };
  const app = criarApp({ logger, chaveInterna: CHAVE, utilizadores });
  const pedir = (metodo, caminho) => request(app)[metodo](`/api/v1${caminho}`).set('X-Internal-Api-Key', CHAVE);
  return { utilizadores, pedir, app };
}

describe('GET /users?authSub= (ACC-01)', () => {
  it('200 com o UtilizadorRegisto quando existe', async () => {
    const { pedir, utilizadores } = montar({ procurarPorAuthSub: vi.fn(async () => SARA) });
    const res = await pedir('get', '/users?authSub=google-oauth2%7C123');
    expect(res.status).toBe(200);
    expect(res.body).toEqual(SARA);
    expect(utilizadores.procurarPorAuthSub).toHaveBeenCalledWith('google-oauth2|123');
  });

  it('404 NAO_ENCONTRADO quando a conta do Auth0 ainda não tem Utilizador', async () => {
    const res = await montar().pedir('get', '/users?authSub=auth0%7Cnovo');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ codigo: 'NAO_ENCONTRADO', mensagem: 'Recurso não encontrado.' });
  });

  it('422 VALIDACAO sem authSub, vazio ou com mais de 255 caracteres (não chega à BD)', async () => {
    const { pedir, utilizadores } = montar();
    for (const query of ['', '?authSub=', '?authSub=%20%20', `?authSub=${'a'.repeat(256)}`]) {
      const res = await pedir('get', `/users${query}`);
      expect(res.status).toBe(422);
      expect(res.body.codigo).toBe('VALIDACAO');
      expect(res.body.campos[0].campo).toBe('authSub');
    }
    expect(utilizadores.procurarPorAuthSub).not.toHaveBeenCalled();
  });

  it('401 sem a chave interna (regra 1)', async () => {
    const res = await request(montar().app).get('/api/v1/users?authSub=x');
    expect(res.status).toBe(401);
  });
});

describe('POST /users (ACC-01)', () => {
  const corpo = { authSub: 'google-oauth2|123', nome: 'Sara Freire', email: 'sara@exemplo.pt' };

  it('201 com o UtilizadorRegisto; só os campos do contrato chegam ao repositório, sem espaços nas pontas', async () => {
    const { pedir, utilizadores } = montar();
    const res = await pedir('post', '/users').send({ ...corpo, nome: '  Sara Freire ', idUtilizador: 99, admin: true });
    expect(res.status).toBe(201);
    expect(res.body).toEqual(SARA);
    expect(utilizadores.criar).toHaveBeenCalledWith(corpo);
  });

  it('409 EMAIL_JA_REGISTADO quando o email ou o authSub já existem', async () => {
    const { pedir } = montar({ criar: vi.fn(async () => Promise.reject(emailJaRegistado())) });
    const res = await pedir('post', '/users').send(corpo);
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ codigo: 'EMAIL_JA_REGISTADO', mensagem: 'Já existe uma conta com este email.' });
  });

  it('422 com TODOS os campos inválidos de uma vez', async () => {
    const { pedir, utilizadores } = montar();
    const res = await pedir('post', '/users').send({ nome: 'x'.repeat(46), email: 'nao-e-email' });
    expect(res.status).toBe(422);
    expect(res.body).toEqual({
      codigo: 'VALIDACAO',
      mensagem: 'Há campos inválidos.',
      campos: [
        { campo: 'authSub', erro: 'obrigatório' },
        { campo: 'nome', erro: 'máximo 45 caracteres' },
        { campo: 'email', erro: 'formato inválido' },
      ],
    });
    expect(utilizadores.criar).not.toHaveBeenCalled();
  });

  it('422 com campos que não são texto, com corpo vazio ou com um array', async () => {
    const { pedir } = montar();
    const tipos = await pedir('post', '/users').send({ authSub: 123, nome: null, email: ['a@b.pt'] });
    expect(tipos.status).toBe(422);
    expect(tipos.body.campos.map((c) => c.campo)).toEqual(['authSub', 'nome', 'email']);

    expect((await pedir('post', '/users')).status).toBe(422);
    expect((await pedir('post', '/users').send([corpo])).status).toBe(422);
  });

  it('nome com 45 caracteres exatos é aceite (limite da coluna)', async () => {
    const res = await montar().pedir('post', '/users').send({ ...corpo, nome: 'n'.repeat(45) });
    expect(res.status).toBe(201);
  });

  it('400 PEDIDO_INVALIDO com JSON partido', async () => {
    const res = await montar().pedir('post', '/users').set('Content-Type', 'application/json').send('{"authSub":');
    expect(res.status).toBe(400);
    expect(res.body.codigo).toBe('PEDIDO_INVALIDO');
  });

  it('500 ERRO_INTERNO sem detalhes se a BD falhar', async () => {
    const { pedir } = montar({ criar: vi.fn(async () => Promise.reject(new Error('ECONNRESET 10.0.0.5'))) });
    const res = await pedir('post', '/users').send(corpo);
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ codigo: 'ERRO_INTERNO', mensagem: 'Ocorreu um erro inesperado. Tente novamente.' });
  });
});

describe('GET /users/{idUtilizador} (ACC-04, PER-07, PER-08)', () => {
  it('200 quando existe', async () => {
    const { pedir, utilizadores } = montar({ obterPorId: vi.fn(async () => SARA) });
    const res = await pedir('get', '/users/7');
    expect(res.status).toBe(200);
    expect(res.body).toEqual(SARA);
    expect(utilizadores.obterPorId).toHaveBeenCalledWith(7);
  });

  it('404 quando não existe', async () => {
    const res = await montar().pedir('get', '/users/999');
    expect(res.status).toBe(404);
    expect(res.body.codigo).toBe('NAO_ENCONTRADO');
  });

  it('422 quando o id não é um inteiro ≥ 1 (não chega à BD)', async () => {
    const { pedir, utilizadores } = montar();
    for (const id of ['abc', '0', '-1', '7.5', '1e3', '99999999999999999999']) {
      const res = await pedir('get', `/users/${id}`);
      expect(res.status, id).toBe(422);
      expect(res.body.campos).toEqual([{ campo: 'idUtilizador', erro: 'tem de ser um inteiro maior ou igual a 1' }]);
    }
    expect(utilizadores.obterPorId).not.toHaveBeenCalled();
  });
});

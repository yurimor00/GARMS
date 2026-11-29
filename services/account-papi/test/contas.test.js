// Regras da conta (ACC-01) com uma User SAPI falsa em memória.
import { describe, expect, it } from 'vitest';
import { servicoIndisponivel } from '@garms/common';
import { criarServicoContas, MENSAGEM_EMAIL_JA_REGISTADO, paraConta } from '../src/contas.js';
import { userSapiFalsa, utilizador } from './utils.js';

const DADOS = { authSub: 'auth0|novo', nome: 'Sara Freire', email: 'sara@exemplo.pt' };

describe('paraConta', () => {
  it('tira o authSub e devolve fotoPerfilUrl a null (o URL assinado é da Wardrobe SAPI)', () => {
    const conta = paraConta(utilizador(7, 'auth0|abc', { fotoPerfil: 'avatares/7.jpg' }));
    expect(conta).toEqual({
      idUtilizador: 7,
      nome: 'Sara Freire',
      email: 'auth0abc@exemplo.pt',
      fotoPerfilUrl: null,
      dataCriado: '2026-11-29T10:00:00.000Z',
    });
    expect(conta).not.toHaveProperty('authSub');
  });
});

describe('resolverConta (ACC-01)', () => {
  it('a conta já existe: devolve-a sem criar nada (criada = false → 200)', async () => {
    const userSapi = userSapiFalsa([utilizador(7, DADOS.authSub)]);
    const { criada, conta } = await criarServicoContas(userSapi).resolverConta(DADOS);
    expect(criada).toBe(false);
    expect(conta.idUtilizador).toBe(7);
    expect(userSapi.chamadas.map(([nome]) => nome)).toEqual(['procurarPorAuthSub']);
  });

  it('primeiro login: cria a conta (criada = true → 201)', async () => {
    const userSapi = userSapiFalsa();
    const { criada, conta } = await criarServicoContas(userSapi).resolverConta(DADOS);
    expect(criada).toBe(true);
    expect(conta).toMatchObject({ idUtilizador: 100, nome: 'Sara Freire', email: 'sara@exemplo.pt', fotoPerfilUrl: null });
    expect(userSapi.chamadas).toEqual([
      ['procurarPorAuthSub', DADOS.authSub],
      ['criar', DADOS],
    ]);
  });

  it('pedido simultâneo do mesmo login (409 do authSub): devolve a conta que o outro criou (200)', async () => {
    // Entre o GET e o POST, outro pedido (ou outra réplica) cria a mesma conta
    const userSapi = userSapiFalsa([], {
      antesDeCriar: (dados, guardar) => guardar(utilizador(42, dados.authSub, { email: dados.email })),
    });
    const { criada, conta } = await criarServicoContas(userSapi).resolverConta(DADOS);
    expect(criada).toBe(false);
    expect(conta.idUtilizador).toBe(42);
    expect(userSapi.chamadas.map(([nome]) => nome)).toEqual(['procurarPorAuthSub', 'criar', 'procurarPorAuthSub']);
  });

  it('email de outra conta (outro método de login): 409 EMAIL_JA_REGISTADO', async () => {
    const userSapi = userSapiFalsa([utilizador(7, 'google-oauth2|123', { email: DADOS.email })]);
    await expect(criarServicoContas(userSapi).resolverConta(DADOS)).rejects.toMatchObject({
      estado: 409,
      codigo: 'EMAIL_JA_REGISTADO',
      message: MENSAGEM_EMAIL_JA_REGISTADO,
    });
    // Não mexeu na conta que já existia
    expect(userSapi.utilizadores).toHaveLength(1);
  });

  it('User SAPI indisponível: o 503 passa para cima', async () => {
    const userSapi = userSapiFalsa();
    userSapi.procurarPorAuthSub = async () => {
      throw servicoIndisponivel();
    };
    await expect(criarServicoContas(userSapi).resolverConta(DADOS)).rejects.toMatchObject({ estado: 503 });
  });
});

describe('obterConta (ACC-04)', () => {
  it('existe: devolve a Conta', async () => {
    const conta = await criarServicoContas(userSapiFalsa([utilizador(7, 'auth0|abc')])).obterConta(7);
    expect(conta.idUtilizador).toBe(7);
  });

  it('não existe: 404 NAO_ENCONTRADO', async () => {
    await expect(criarServicoContas(userSapiFalsa()).obterConta(7)).rejects.toMatchObject({
      estado: 404,
      codigo: 'NAO_ENCONTRADO',
    });
  });
});

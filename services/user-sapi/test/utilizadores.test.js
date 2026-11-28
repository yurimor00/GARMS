// Testes unitários do acesso aos dados (passo 3 do SCRUM-105), com um pool do MySQL falso.
// Os testes contra o MySQL real ficam nos testes de integração (passo 5).
import { describe, expect, it, vi } from 'vitest';
import { ErroApi } from '@garms/common';
import { criarRepositorioUtilizadores } from '../src/utilizadores.js';

const SARA = {
  idUtilizador: 7,
  authSub: 'google-oauth2|123',
  nome: 'Sara Freire',
  email: 'sara@exemplo.pt',
  fotoPerfil: null,
  dataCriado: new Date('2026-10-01T10:00:00Z'),
};

function erroDuplicado() {
  return Object.assign(new Error("Duplicate entry 'sara@exemplo.pt' for key 'uq_utilizador_email'"), {
    errno: 1062,
    code: 'ER_DUP_ENTRY',
  });
}

/** Ligação falsa: cada chamada a execute devolve a resposta seguinte da lista (ou lança, se for um Error). */
function ligacaoFalsa(respostas) {
  const fila = [...respostas];
  return {
    beginTransaction: vi.fn(async () => {}),
    commit: vi.fn(async () => {}),
    rollback: vi.fn(async () => {}),
    release: vi.fn(),
    execute: vi.fn(async () => {
      const r = fila.shift();
      if (r instanceof Error) throw r;
      return r;
    }),
  };
}

describe('User SAPI: repositório de utilizadores', () => {
  it('ACC-01 procurarPorAuthSub: SQL parametrizado, colunas explícitas e devolve o utilizador', async () => {
    const pool = { execute: vi.fn(async () => [[SARA]]) };
    const repo = criarRepositorioUtilizadores(pool);

    expect(await repo.procurarPorAuthSub('google-oauth2|123')).toEqual(SARA);
    const [sql, params] = pool.execute.mock.calls[0];
    expect(sql).toBe('SELECT idUtilizador, authSub, nome, email, fotoPerfil, dataCriado FROM Utilizador WHERE authSub = ?');
    expect(params).toEqual(['google-oauth2|123']);
  });

  it('procurarPorAuthSub e obterPorId devolvem null quando não há linha', async () => {
    const pool = { execute: vi.fn(async () => [[]]) };
    const repo = criarRepositorioUtilizadores(pool);
    expect(await repo.procurarPorAuthSub('nao-existe')).toBeNull();
    expect(await repo.obterPorId(999)).toBeNull();
  });

  it('obterPorId: o id vai como parâmetro, nunca colado no SQL', async () => {
    const pool = { execute: vi.fn(async () => [[SARA]]) };
    await criarRepositorioUtilizadores(pool).obterPorId(7);
    const [sql, params] = pool.execute.mock.calls[0];
    expect(sql).toMatch(/WHERE idUtilizador = \?$/);
    expect(sql).not.toMatch(/\*/);
    expect(params).toEqual([7]);
  });

  it('ACC-01 criar: Utilizador e PreferenciaUtilizador na mesma transação, com COMMIT', async () => {
    const ligacao = ligacaoFalsa([[{ insertId: 7 }], [{ affectedRows: 1 }], [[SARA]]]);
    const pool = { getConnection: vi.fn(async () => ligacao) };

    const criado = await criarRepositorioUtilizadores(pool).criar({
      authSub: 'google-oauth2|123',
      nome: 'Sara Freire',
      email: 'sara@exemplo.pt',
    });

    expect(criado).toEqual(SARA);
    expect(ligacao.beginTransaction).toHaveBeenCalledOnce();
    expect(ligacao.execute.mock.calls[0]).toEqual([
      'INSERT INTO Utilizador (authSub, nome, email) VALUES (?, ?, ?)',
      ['google-oauth2|123', 'Sara Freire', 'sara@exemplo.pt'],
    ]);
    // Só o idUtilizador: os valores por omissão são os DEFAULT da tabela
    expect(ligacao.execute.mock.calls[1]).toEqual(['INSERT INTO PreferenciaUtilizador (idUtilizador) VALUES (?)', [7]]);
    expect(ligacao.commit).toHaveBeenCalledOnce();
    expect(ligacao.rollback).not.toHaveBeenCalled();
    expect(ligacao.release).toHaveBeenCalledOnce();
  });

  it('criar: se o INSERT das preferências falhar, faz ROLLBACK (não fica utilizador sem preferências)', async () => {
    const falha = new Error('ligação perdida');
    const ligacao = ligacaoFalsa([[{ insertId: 7 }], falha]);
    const pool = { getConnection: vi.fn(async () => ligacao) };

    await expect(
      criarRepositorioUtilizadores(pool).criar({ authSub: 'a', nome: 'b', email: 'c@d.pt' }),
    ).rejects.toBe(falha);
    expect(ligacao.rollback).toHaveBeenCalledOnce();
    expect(ligacao.commit).not.toHaveBeenCalled();
    expect(ligacao.release).toHaveBeenCalledOnce();
  });

  it('criar: email ou authSub repetido (MySQL 1062) dá 409 EMAIL_JA_REGISTADO, com ROLLBACK', async () => {
    const ligacao = ligacaoFalsa([erroDuplicado()]);
    const pool = { getConnection: vi.fn(async () => ligacao) };

    const erro = await criarRepositorioUtilizadores(pool)
      .criar({ authSub: 'a', nome: 'b', email: 'sara@exemplo.pt' })
      .catch((e) => e);

    expect(erro).toBeInstanceOf(ErroApi);
    expect(erro.estado).toBe(409);
    expect(erro.paraJson()).toEqual({ codigo: 'EMAIL_JA_REGISTADO', mensagem: 'Já existe uma conta com este email.' });
    expect(ligacao.rollback).toHaveBeenCalledOnce();
    expect(ligacao.release).toHaveBeenCalledOnce();
  });
});

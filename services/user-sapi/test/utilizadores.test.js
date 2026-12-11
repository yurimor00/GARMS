// SCRUM49_PASSO214_ADAPTADO
// Testes unitários do acesso aos dados (passo 3 do SCRUM-105), com um pool do MySQL falso.
// Os testes contra o MySQL real ficam nos testes de integração (passo 5).
import { describe, expect, it, vi } from 'vitest';
import { adaptarPoolTransacional, adaptarLigacaoTransacional, chamadasSemGuarda } from './suporte-transacoes.js';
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
    const repo = criarRepositorioUtilizadores(adaptarPoolTransacional(pool));

    expect(await repo.procurarPorAuthSub('google-oauth2|123')).toEqual(SARA);
    const [sql, params] = pool.execute.mock.calls[0];
    expect(sql).toContain('FROM Utilizador AS u');
    expect(sql).toContain('WHERE u.authSub = ?');
    expect(sql).toContain('FROM EliminacaoContaPendente AS e');
    expect(params).toEqual(['google-oauth2|123']);
  });

  it('procurarPorAuthSub e obterPorId devolvem null quando não há linha', async () => {
    const pool = { execute: vi.fn(async () => [[]]) };
    const repo = criarRepositorioUtilizadores(adaptarPoolTransacional(pool));
    expect(await repo.procurarPorAuthSub('nao-existe')).toBeNull();
    expect(await repo.obterPorId(999)).toBeNull();
  });

  it('obterPorId: o id vai como parâmetro, nunca colado no SQL', async () => {
    const pool = { execute: vi.fn(async () => [[SARA]]) };
    await criarRepositorioUtilizadores(adaptarPoolTransacional(pool)).obterPorId(7);
    const [sql, params] = pool.execute.mock.calls[0];
    expect(sql).toContain('WHERE u.idUtilizador = ?');
    expect(sql).toContain('FROM EliminacaoContaPendente AS e');
    expect(sql).not.toMatch(/\*/);
    expect(params).toEqual([7]);
  });

  it('ACC-01 criar: Utilizador e PreferenciaUtilizador na mesma transação, com COMMIT', async () => {
    const ligacao = ligacaoFalsa([[{ insertId: 7 }], [{ affectedRows: 1 }], [[SARA]]]);
    const pool = { getConnection: vi.fn(async () => ligacao) };

    const criado = await criarRepositorioUtilizadores(adaptarPoolTransacional(pool)).criar({
      authSub: 'google-oauth2|123',
      nome: 'Sara Freire',
      email: 'sara@exemplo.pt',
    });

    expect(criado).toEqual(SARA);
    expect(ligacao.beginTransaction).toHaveBeenCalledOnce();
    expect(ligacao.execute.mock.calls[0][0]).toContain('INSERT INTO Utilizador (authSub, nome, email)');
    expect(ligacao.execute.mock.calls[0][0]).toContain('FROM EliminacaoContaPendente');
    expect(ligacao.execute.mock.calls[0][0]).toContain('FROM BloqueioIdentidadeEliminada');
    expect(ligacao.execute.mock.calls[0][1]).toEqual([
      'google-oauth2|123', 'Sara Freire', 'sara@exemplo.pt', 'google-oauth2|123', 'google-oauth2|123',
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
      criarRepositorioUtilizadores(adaptarPoolTransacional(pool)).criar({ authSub: 'a', nome: 'b', email: 'c@d.pt' }),
    ).rejects.toBe(falha);
    expect(ligacao.rollback).toHaveBeenCalledOnce();
    expect(ligacao.commit).not.toHaveBeenCalled();
    expect(ligacao.release).toHaveBeenCalledOnce();
  });

  it('criar: email ou authSub repetido (MySQL 1062) dá 409 EMAIL_JA_REGISTADO, com ROLLBACK', async () => {
    const ligacao = ligacaoFalsa([erroDuplicado()]);
    const pool = { getConnection: vi.fn(async () => ligacao) };

    const erro = await criarRepositorioUtilizadores(adaptarPoolTransacional(pool))
      .criar({ authSub: 'a', nome: 'b', email: 'sara@exemplo.pt' })
      .catch((e) => e);

    expect(erro).toBeInstanceOf(ErroApi);
    expect(erro.estado).toBe(409);
    expect(erro.paraJson()).toEqual({ codigo: 'EMAIL_JA_REGISTADO', mensagem: 'Já existe uma conta com este email.' });
    expect(ligacao.rollback).toHaveBeenCalledOnce();
    expect(ligacao.release).toHaveBeenCalledOnce();
  });

  it('PER-01 / PER-02 alterar: só os campos enviados, parametrizado, e devolve o utilizador atualizado', async () => {
    const pool = { execute: vi.fn().mockResolvedValueOnce([{ affectedRows: 1 }]).mockResolvedValueOnce([[SARA]]) };
    const repo = criarRepositorioUtilizadores(adaptarPoolTransacional(pool));

    expect(await repo.alterar(7, { nome: 'Sara F.', fotoPerfil: null })).toEqual(SARA);
    expect(pool.execute.mock.calls[0][0]).toContain('UPDATE Utilizador AS u SET nome = ?, fotoPerfil = ?');
    expect(pool.execute.mock.calls[0][0]).toContain('FROM EliminacaoContaPendente AS e');
    expect(pool.execute.mock.calls[0][1]).toEqual(['Sara F.', null, 7]);
    expect(pool.execute.mock.calls[1][0]).toContain('WHERE u.idUtilizador = ?');
    expect(pool.execute.mock.calls[1][0]).toContain('FROM EliminacaoContaPendente AS e');
  });

  it('alterar devolve null quando o utilizador não existe', async () => {
    const pool = { execute: vi.fn().mockResolvedValueOnce([{ affectedRows: 0 }]).mockResolvedValueOnce([[]]) };
    expect(await criarRepositorioUtilizadores(adaptarPoolTransacional(pool)).alterar(999, { nome: 'X' })).toBeNull();
  });

  it('alterar ignora campos fora da lista (email e authSub não se alteram aqui)', async () => {
    const pool = { execute: vi.fn().mockResolvedValueOnce([{}]).mockResolvedValueOnce([[SARA]]) };
    await criarRepositorioUtilizadores(adaptarPoolTransacional(pool)).alterar(7, { nome: 'Sara', email: 'outro@x.pt', authSub: 'x' });
    expect(pool.execute.mock.calls[0][0]).toContain('UPDATE Utilizador AS u SET nome = ?');
    expect(pool.execute.mock.calls[0][0]).toContain('FROM EliminacaoContaPendente AS e');
  });
});


describe('SCRUM-49: conta com eliminacao pendente', () => {
  it('oculta a conta das consultas por authSub', async () => {
    const pool = { execute: vi.fn(async () => [[]]) };
    expect(await criarRepositorioUtilizadores(adaptarPoolTransacional(pool)).procurarPorAuthSub('auth0|pendente')).toBeNull();
    expect(pool.execute.mock.calls[0][0]).toContain('NOT EXISTS');
    expect(pool.execute.mock.calls[0][0]).toContain('EliminacaoContaPendente');
  });

  it('oculta a conta das consultas por id', async () => {
    const pool = { execute: vi.fn(async () => [[]]) };
    expect(await criarRepositorioUtilizadores(adaptarPoolTransacional(pool)).obterPorId(7)).toBeNull();
    expect(pool.execute.mock.calls[0][0]).toContain('NOT EXISTS');
    expect(pool.execute.mock.calls[0][1]).toEqual([7]);
  });

  it('nao modifica uma conta quando ha intencao pendente', async () => {
    const pool = {
      execute: vi.fn()
        .mockResolvedValueOnce([{ affectedRows: 0 }])
        .mockResolvedValueOnce([[]]),
    };
    expect(await criarRepositorioUtilizadores(adaptarPoolTransacional(pool)).alterar(7, { nome: 'Novo' })).toBeNull();
    expect(pool.execute.mock.calls[0][0]).toContain('NOT EXISTS');
    expect(pool.execute.mock.calls[1][0]).toContain('NOT EXISTS');
  });

  it('rejeita a recriacao com authSub ainda pendente e faz rollback', async () => {
    const ligacao = ligacaoFalsa([[{ affectedRows: 0, insertId: 0 }]]);
    const pool = { getConnection: vi.fn(async () => ligacao) };
    await expect(
      criarRepositorioUtilizadores(adaptarPoolTransacional(pool)).criar({ authSub: 'auth0|pendente', nome: 'Teste', email: 'teste@exemplo.pt' }),
    ).rejects.toMatchObject({ estado: 409, codigo: 'CONTA_EM_ELIMINACAO' });
    expect(ligacao.rollback).toHaveBeenCalledOnce();
    expect(ligacao.commit).not.toHaveBeenCalled();
  });
});

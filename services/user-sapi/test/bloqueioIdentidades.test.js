import { describe, expect, it, vi } from 'vitest';
import { criarRepositorioEliminacoesConta } from '../src/eliminacoesConta.js';
import { criarRepositorioUtilizadores } from '../src/utilizadores.js';

function preparar(respostas) {
  const fila = [...respostas];
  const ligacao = {
    beginTransaction: vi.fn(async () => {}),
    commit: vi.fn(async () => {}),
    rollback: vi.fn(async () => {}),
    release: vi.fn(),
    execute: vi.fn(async () => {
      const x = fila.shift();
      if (x instanceof Error) throw x;
      if (!x) throw new Error('Teste: SQL a mais');
      return x;
    }),
  };
  const pool = { getConnection: vi.fn(async () => ligacao), execute: vi.fn() };
  return { ligacao, pool, repo: criarRepositorioEliminacoesConta(pool) };
}

const TASK = [[[{ authSub: 'auth0|eliminado' }]]];
const AUSENTE = [[[]]];
const OK = [[{ affectedRows: 1 }]];

describe('SCRUM-49: bloqueio temporario apos eliminar conta', () => {
  it('persiste hash antes de apagar tarefa, na mesma transacao', async () => {
    const { ligacao, repo } = preparar([...TASK, ...AUSENTE, ...OK, ...OK]);
    expect(await repo.concluir(7, 'token')).toBe(true);
    expect(ligacao.execute.mock.calls.map(([sql]) => sql.trim().split(/\s+/).slice(0, 3).join(' '))).toEqual([
      'SELECT authSub FROM', 'SELECT idUtilizador FROM', 'INSERT INTO BloqueioIdentidadeEliminada',
      'DELETE FROM EliminacaoContaPendente',
    ]);
    expect(ligacao.execute.mock.calls[2][1]).toEqual(['auth0|eliminado']);
    expect(ligacao.execute.mock.calls[2][0]).toContain('INTERVAL 48 HOUR');
    expect(ligacao.commit).toHaveBeenCalledOnce();
    expect(ligacao.release).toHaveBeenCalledOnce();
  });

  it('reserva expirada nao cria bloqueio', async () => {
    const { ligacao, repo } = preparar([[[]]]);
    expect(await repo.concluir(7, 'token-antigo')).toBe(false);
    expect(ligacao.execute).toHaveBeenCalledOnce();
    expect(ligacao.rollback).toHaveBeenCalledOnce();
  });

  it('utilizador existente nao autoriza conclusao nem bloqueio', async () => {
    const { ligacao, repo } = preparar([...TASK, [[{ idUtilizador: 7 }]]]);
    expect(await repo.concluir(7, 'token')).toBe(false);
    expect(ligacao.execute).toHaveBeenCalledTimes(2);
    expect(ligacao.rollback).toHaveBeenCalledOnce();
  });

  it('falha no INSERT do hash faz rollback e mantem a tarefa', async () => {
    const falha = new Error('falha mysql');
    const { ligacao, repo } = preparar([...TASK, ...AUSENTE, falha]);
    await expect(repo.concluir(7, 'token')).rejects.toBe(falha);
    expect(ligacao.rollback).toHaveBeenCalledOnce();
    expect(ligacao.commit).not.toHaveBeenCalled();
  });

  it('DELETE inconsistente faz rollback do hash e da conclusao', async () => {
    const { ligacao, repo } = preparar([...TASK, ...AUSENTE, ...OK, [{ affectedRows: 0 }]]);
    await expect(repo.concluir(7, 'token')).rejects.toThrow(/alterada antes da conclusao/);
    expect(ligacao.rollback).toHaveBeenCalledOnce();
  });

  it('na criacao verifica bloqueio por hash ativo, sem guardar authSub em claro no bloqueio', async () => {
    const { ligacao, pool } = preparar([
      [{ affectedRows: 1, insertId: 7 }], [{ affectedRows: 1 }], [[{ idUtilizador: 7 }]],
    ]);
    await criarRepositorioUtilizadores(pool).criar({ authSub: 'auth0|eliminado', nome: 'Teste', email: 'e@example.invalid' });
    const [sql, valores] = ligacao.execute.mock.calls[0];
    expect(sql).toContain('FROM BloqueioIdentidadeEliminada');
    expect(sql).toContain('UNHEX(SHA2(?, 256))');
    expect(sql).toContain('expiraEm > NOW()');
    expect(valores).toEqual(['auth0|eliminado', 'Teste', 'e@example.invalid', 'auth0|eliminado', 'auth0|eliminado']);
  });

  it('a limpeza de hashes expirados acontece quando o CronJob encontra fila vazia', async () => {
    const { pool, repo } = preparar([]);
    pool.execute
      .mockResolvedValueOnce([{ affectedRows: 0 }])
      .mockResolvedValueOnce([{ affectedRows: 1 }]);
    expect(await repo.reclamar()).toBe(null);
    expect(pool.execute.mock.calls[1][0]).toContain('DELETE FROM BloqueioIdentidadeEliminada');
    expect(pool.execute.mock.calls[1][0]).toContain('expiraEm <= NOW()');
    expect(pool.execute.mock.calls[1][0]).toContain('LIMIT 1000');
  });
});

import { describe, expect, it, vi } from 'vitest';
import { bloquearUtilizadorAtivo } from '../src/contaAtivaTransacao.js';
import { criarRepositorioEliminacoesConta } from '../src/eliminacoesConta.js';

function ligacao(respostas) {
  const fila = [...respostas];
  return {
    beginTransaction: vi.fn(async () => {}),
    commit: vi.fn(async () => {}),
    rollback: vi.fn(async () => {}),
    release: vi.fn(),
    execute: vi.fn(async () => {
      if (!fila.length) throw new Error('SQL inesperado no mock');
      const valor = fila.shift();
      if (valor instanceof Error) throw valor;
      return valor;
    }),
  };
}

describe('SCRUM-49: protocolo transacional de eliminacao', () => {
  it('bloqueia a linha do utilizador antes de verificar intencao', async () => {
    const conn = ligacao([[[{ idUtilizador: 7 }]], [[]]]);
    expect(await bloquearUtilizadorAtivo(conn, 7)).toBe(true);
    expect(conn.execute.mock.calls[0][0]).toContain('FOR UPDATE');
    expect(conn.execute.mock.calls[1][0]).toContain('EliminacaoContaPendente');
    expect(conn.execute.mock.calls.map((c) => c[1])).toEqual([[7], [7]]);
  });
  it('recusa linha inexistente sem tentar escrever', async () => {
    const conn = ligacao([[[]]]);
    expect(await bloquearUtilizadorAtivo(conn, 7)).toBe(false);
    expect(conn.execute).toHaveBeenCalledOnce();
  });
  it('recusa uma intencao de eliminacao existente', async () => {
    const conn = ligacao([[[{ idUtilizador: 7 }]], [[{ idUtilizador: 7 }]]]);
    expect(await bloquearUtilizadorAtivo(conn, 7)).toBe(false);
  });
  it('regista a intencao apenas depois de bloquear a mesma linha', async () => {
    const conn = ligacao([
      [[{ idUtilizador: 7, authSub: 'auth0|sara' }]],
      [{ affectedRows: 1 }],
      [[{ idUtilizador: 7, authSub: 'auth0|sara' }]],
    ]);
    const repo = criarRepositorioEliminacoesConta({ getConnection: async () => conn });
    expect(await repo.registar(7, 'auth0|sara')).toEqual({ idUtilizador: 7 });
    expect(conn.execute.mock.calls[0][0]).toContain('FOR UPDATE');
    expect(conn.execute.mock.calls[1][0]).toContain('INSERT INTO EliminacaoContaPendente');
    expect(conn.commit).toHaveBeenCalledOnce();
    expect(conn.release).toHaveBeenCalledOnce();
  });
  it('registar intencao apos DELETE e idempotente', async () => {
    const conn = ligacao([[[]], [[{ idUtilizador: 7, authSub: 'auth0|sara' }]]]);
    const repo = criarRepositorioEliminacoesConta({ getConnection: async () => conn });
    expect(await repo.registar(7, 'auth0|sara')).toEqual({ idUtilizador: 7 });
    expect(conn.execute.mock.calls).toHaveLength(2);
    expect(conn.commit).toHaveBeenCalledOnce();
  });
  it('falhas de registo fazem rollback e libertam a ligacao', async () => {
    const falha = new Error('MySQL offline');
    const conn = ligacao([[[{ idUtilizador: 7, authSub: 'auth0|sara' }]], falha]);
    const repo = criarRepositorioEliminacoesConta({ getConnection: async () => conn });
    await expect(repo.registar(7, 'auth0|sara')).rejects.toBe(falha);
    expect(conn.rollback).toHaveBeenCalledOnce();
    expect(conn.commit).not.toHaveBeenCalled();
    expect(conn.release).toHaveBeenCalledOnce();
  });
});

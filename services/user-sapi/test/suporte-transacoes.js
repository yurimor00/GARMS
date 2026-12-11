// SCRUM-49: permite que mocks antigos simulem a nova verificacao transacional.
// A garantia de concorrencia real e testada separadamente contra MySQL descartavel.
import { vi } from 'vitest';

const BLOQUEIO = 'SELECT idUtilizador FROM Utilizador WHERE idUtilizador = ? FOR UPDATE';
const REGISTO_BLOQUEIO = 'SELECT idUtilizador, authSub FROM Utilizador WHERE idUtilizador = ? FOR UPDATE';
const PENDENTE = 'SELECT idUtilizador FROM EliminacaoContaPendente WHERE idUtilizador = ?';

export function chamadaDeGuarda(sql) {
  return sql === BLOQUEIO || sql === REGISTO_BLOQUEIO || sql === PENDENTE;
}

export function chamadasSemGuarda(ligacao) {
  return ligacao.execute.mock.calls.filter(([sql]) => !chamadaDeGuarda(sql));
}

export function adaptarLigacaoTransacional(ligacao, { pendente = false, utilizadorExiste = true } = {}) {
  const original = ligacao.execute.bind(ligacao);
  ligacao.execute = vi.fn(async (sql, params) => {
    if (sql === BLOQUEIO) return [utilizadorExiste ? [{ idUtilizador: params[0] }] : []];
    if (sql === REGISTO_BLOQUEIO) {
      return [utilizadorExiste ? [{ idUtilizador: params[0], authSub: 'auth0|sara' }] : []];
    }
    if (sql === PENDENTE) return [pendente ? [{ idUtilizador: params[0] }] : []];
    return original(sql, params);
  });
  return ligacao;
}

export function adaptarPoolTransacional(pool, opcoes) {
  if (typeof pool.getConnection !== 'function') {
    pool.getConnection = vi.fn(async () => adaptarLigacaoTransacional({
      beginTransaction: vi.fn(async () => {}),
      commit: vi.fn(async () => {}),
      rollback: vi.fn(async () => {}),
      release: vi.fn(),
      execute: (...args) => pool.execute(...args),
    }, opcoes));
  }
  return pool;
}

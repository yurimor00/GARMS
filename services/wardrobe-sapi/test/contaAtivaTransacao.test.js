import { describe, expect, it, vi } from 'vitest';
import {
  contaAtivaNaTransacao, SQL_CONTA_PARTILHADA, SQL_ELIMINACAO_PENDENTE,
} from '../src/contaAtivaTransacao.js';

function ligacao({ existe = true, pendente = false, erro = null } = {}) {
  const execute = vi.fn(async (sql) => {
    if (erro) throw erro;
    if (sql === SQL_CONTA_PARTILHADA) return [existe ? [{ idUtilizador: 7 }] : []];
    if (sql === SQL_ELIMINACAO_PENDENTE) return [pendente ? [{ idUtilizador: 7 }] : []];
    throw new Error('SQL inesperado');
  });
  return { execute };
}

describe('SCRUM-49: conta ativa dentro da transacao Wardrobe', () => {
  it('primeiro bloqueia Utilizador FOR SHARE e so depois consulta a intencao', async () => {
    const db = ligacao();
    expect(await contaAtivaNaTransacao(db, 7)).toBe(true);
    expect(db.execute.mock.calls).toEqual([
      [SQL_CONTA_PARTILHADA, [7]], [SQL_ELIMINACAO_PENDENTE, [7]],
    ]);
  });

  it('pendente: bloqueia qualquer escrita', async () => {
    const db = ligacao({ pendente: true });
    expect(await contaAtivaNaTransacao(db, 7)).toBe(false);
  });

  it('utilizador eliminado: nao tenta consultar a intencao', async () => {
    const db = ligacao({ existe: false });
    expect(await contaAtivaNaTransacao(db, 7)).toBe(false);
    expect(db.execute).toHaveBeenCalledOnce();
  });

  it('erro MySQL: falha fechada (nunca devolve true)', async () => {
    const falha = new Error('MySQL indisponivel');
    const db = ligacao({ erro: falha });
    await expect(contaAtivaNaTransacao(db, 7)).rejects.toBe(falha);
  });
});

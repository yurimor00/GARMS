import { describe, expect, it, vi } from 'vitest';
import {
  protegerFotosComContaAtiva,
  SQL_CONTA_PARTILHADA,
  SQL_ELIMINACAO_PENDENTE,
} from '../src/protecaoUploads.js';

function montar({ existe = true, pendente = false, falhar = null } = {}) {
  const ordem = [];
  const guardar = vi.fn(async () => {
    ordem.push('supabase');
    if (falhar === 'storage') throw new Error('Storage indisponível');
    return { foto: 'pecas/7/a.jpg', url: 'https://exemplo.invalid/a.jpg' };
  });
  const fotos = { guardar, assinar: vi.fn(), apagarDoUtilizador: vi.fn() };
  const ligacao = {
    beginTransaction: vi.fn(async () => { ordem.push('begin'); }),
    execute: vi.fn(async (sql) => {
      ordem.push(sql === SQL_CONTA_PARTILHADA ? 'lock' : 'pendente');
      if (falhar === 'mysql') throw new Error('MySQL indisponível');
      if (sql === SQL_CONTA_PARTILHADA) return [existe ? [{ idUtilizador: 7 }] : []];
      if (sql === SQL_ELIMINACAO_PENDENTE) return [pendente ? [{ idUtilizador: 7 }] : []];
      throw new Error('SQL inesperado');
    }),
    commit: vi.fn(async () => { ordem.push('commit'); }),
    rollback: vi.fn(async () => { ordem.push('rollback'); }),
    release: vi.fn(() => { ordem.push('release'); }),
  };
  const pool = { getConnection: vi.fn(async () => ligacao) };
  return { protegidas: protegerFotosComContaAtiva(fotos, pool), fotos, guardar, pool, ligacao, ordem };
}

describe('SCRUM-49: uploads de fotografias com bloqueio partilhado', () => {
  it('só guarda e assina enquanto detém o bloqueio da conta', async () => {
    const { protegidas, ligacao, ordem, fotos } = montar();
    await expect(protegidas.guardar(7, 'peca', { bytes: Buffer.from('a'), formato: 'png' }))
      .resolves.toMatchObject({ foto: 'pecas/7/a.jpg' });
    expect(ordem).toEqual(['begin', 'lock', 'pendente', 'supabase', 'commit', 'release']);
    expect(ligacao.execute.mock.calls).toEqual([
      [SQL_CONTA_PARTILHADA, [7]], [SQL_ELIMINACAO_PENDENTE, [7]],
    ]);
    expect(protegidas.assinar).toBe(fotos.assinar);
    expect(protegidas.apagarDoUtilizador).toBe(fotos.apagarDoUtilizador);
  });

  it('conta pendente: responde 404 sem enviar imagem', async () => {
    const { protegidas, guardar, ligacao } = montar({ pendente: true });
    await expect(protegidas.guardar(7, 'avatar', {})).rejects.toMatchObject({ estado: 404 });
    expect(guardar).not.toHaveBeenCalled();
    expect(ligacao.rollback).toHaveBeenCalledOnce();
    expect(ligacao.commit).not.toHaveBeenCalled();
  });

  it('conta apagada: recusa upload com 404', async () => {
    const { protegidas, guardar } = montar({ existe: false });
    await expect(protegidas.guardar(7, 'peca', {})).rejects.toMatchObject({ estado: 404 });
    expect(guardar).not.toHaveBeenCalled();
  });

  it('MySQL indisponível: nunca envia imagem, liberta ligação', async () => {
    const { protegidas, guardar, ligacao } = montar({ falhar: 'mysql' });
    await expect(protegidas.guardar(7, 'peca', {})).rejects.toThrow('MySQL indisponível');
    expect(guardar).not.toHaveBeenCalled();
    expect(ligacao.release).toHaveBeenCalledOnce();
  });

  it('Storage falha: transação revertida e exceção propagada', async () => {
    const { protegidas, ligacao } = montar({ falhar: 'storage' });
    await expect(protegidas.guardar(7, 'peca', {})).rejects.toThrow('Storage indisponível');
    expect(ligacao.rollback).toHaveBeenCalledOnce();
    expect(ligacao.commit).not.toHaveBeenCalled();
  });

  it('id inválido ou dependências ausentes: nunca autoriza sem proteção', async () => {
    const { protegidas, pool } = montar();
    await expect(protegidas.guardar(0, 'peca', {})).rejects.toMatchObject({ estado: 404 });
    expect(pool.getConnection).not.toHaveBeenCalled();
    expect(() => protegerFotosComContaAtiva({}, pool)).toThrow(/obrigatórios/);
    expect(() => protegerFotosComContaAtiva({ guardar() {} }, null)).toThrow(/obrigatórios/);
  });

  it('commit falhado propaga erro e não reporta sucesso ao cliente', async () => {
    const { protegidas, ligacao } = montar();
    ligacao.commit.mockRejectedValueOnce(new Error('Ligação perdida no commit'));
    await expect(protegidas.guardar(7, 'avatar', {})).rejects.toThrow('Ligação perdida no commit');
    expect(ligacao.rollback).toHaveBeenCalledOnce();
    expect(ligacao.release).toHaveBeenCalledOnce();
    // Uma falha após a gravação no Storage pode deixar objeto órfão;
    // precisa de reconciliação durável numa evolução posterior.
  });
});

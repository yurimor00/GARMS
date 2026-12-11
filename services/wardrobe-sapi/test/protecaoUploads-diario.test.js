import { describe, it, expect, vi } from 'vitest';
import { protegerFotosComContaAtiva } from '../src/protecaoUploads.js';

function montar(falha = '') {
  const ordem = [];
  const diario = {
    registar: vi.fn(async () => { ordem.push('registar'); return 'id-tarefa'; }),
    bloquear: vi.fn(async () => { ordem.push('bloquear'); return falha !== 'bloquear'; }),
    confirmar: vi.fn(async () => { ordem.push('confirmar'); return falha !== 'confirmar'; }),
    adiantar: vi.fn(async () => { ordem.push('adiantar'); return true; }),
  };
  const fotos = { guardar: vi.fn(async (id, tipo, imagem, plano) => {
    ordem.push('storage');
    if (falha === 'storage') throw new Error('Storage em baixo');
    return { foto: plano.foto, url: 'https://exemplo.invalid/foto' };
  }) };
  const ligacao = {
    beginTransaction: async () => ordem.push('begin'),
    execute: async (sql) => { ordem.push('read'); return [sql.includes('FOR SHARE') ? [{ idUtilizador: 7 }] : []]; },
    commit: async () => { ordem.push('commit'); if (falha === 'commit') throw new Error('Commit em baixo'); },
    rollback: async () => ordem.push('rollback'),
    release: () => ordem.push('release'),
  };
  return { protegidas: protegerFotosComContaAtiva(fotos, { getConnection: async () => ligacao }, { diario }), fotos, diario, ordem };
}

describe('SCRUM-49: journal antes do upload, confirmação após o commit', () => {
  it('responde sucesso só após confirmar e preserva os caminhos', async () => {
    const { protegidas, fotos, diario, ordem } = montar();
    const res = await protegidas.guardar(7, 'peca', { formato: 'jpeg' });
    expect(res.foto).toMatch(/^pecas\/7\/[a-f0-9-]{36}\.jpg$/);
    expect(ordem).toEqual(['begin', 'read', 'read', 'registar', 'bloquear', 'storage', 'commit', 'confirmar', 'release']);
    expect(diario.registar).toHaveBeenCalledWith({ idUtilizador: 7, foto: res.foto, miniatura: expect.any(String) });
    expect(fotos.guardar.mock.calls[0][3].foto).toBe(res.foto);
  });
  it('falha do Storage deixa tarefa persistente para limpeza', async () => {
    const { protegidas, diario } = montar('storage');
    await expect(protegidas.guardar(7, 'avatar', { formato: 'jpeg' })).rejects.toThrow('Storage em baixo');
    expect(diario.adiantar).toHaveBeenCalledWith('id-tarefa');
    expect(diario.confirmar).not.toHaveBeenCalled();
  });
  it('falha de commit não pode devolver sucesso', async () => {
    const { protegidas, diario } = montar('commit');
    await expect(protegidas.guardar(7, 'avatar', { formato: 'jpeg' })).rejects.toThrow('Commit em baixo');
    expect(diario.adiantar).toHaveBeenCalledWith('id-tarefa');
  });
  it('falha a confirmar diário: deixa tarefa para reconciliação', async () => {
    const { protegidas, diario } = montar('confirmar');
    await expect(protegidas.guardar(7, 'avatar', { formato: 'jpeg' })).rejects.toThrow('diário persistente');
    expect(diario.adiantar).toHaveBeenCalledWith('id-tarefa');
  });
});

import { describe, it, expect, vi } from 'vitest';
import { criarRepositorioUploadsPendentes, criarServicoLimpezaUploads } from '../src/uploadsPendentes.js';

const tarefa = { idUpload: 'abc', idUtilizador: 7, reservaToken: 'token', foto: 'pecas/7/a.jpg', miniatura: 'pecas/7/a_thumb.webp' };
function simular({ falha = false } = {}) {
  const fila = [tarefa];
  const diario = {
    reclamar: vi.fn(async () => fila.shift() ?? null),
    consumir: vi.fn(async (t, apagar) => { await apagar(t.idUtilizador, [t.foto, t.miniatura]); return true; }),
    reagendar: vi.fn(async () => true),
  };
  const fotos = { apagarCaminhos: vi.fn(async () => { if (falha) throw new Error('Storage em baixo'); }) };
  return { diario, fotos, servico: criarServicoLimpezaUploads({ repositorio: diario, fotos }) };
}

describe('SCRUM-49: diário e recuperação de uploads incompletos', () => {
  it('regista caminhos específicos 30 minutos antes de ficar elegível', async () => {
    const pool = { execute: vi.fn(async () => [{ affectedRows: 1 }]), getConnection: vi.fn() };
    const repo = criarRepositorioUploadsPendentes(pool);
    const id = await repo.registar({ idUtilizador: 7, foto: tarefa.foto, miniatura: tarefa.miniatura });
    expect(id).toMatch(/^[a-f0-9-]{36}$/i);
    expect(pool.execute.mock.calls[0][0]).toContain('INTERVAL 30 MINUTE');
    expect(pool.execute.mock.calls[0][1]).toEqual([id, 7, tarefa.foto, tarefa.miniatura]);
  });

  it('não confirma um upload já reclamado', async () => {
    const pool = { execute: vi.fn(async () => [{ affectedRows: 0 }]), getConnection: vi.fn() };
    expect(await criarRepositorioUploadsPendentes(pool).confirmar('id')).toBe(false);
    expect(pool.execute.mock.calls[0][0]).toContain('reservaToken IS NULL');
  });

  it('reclama por token e apenas a partir de proximaTentativaEm', async () => {
    const pool = { execute: vi.fn().mockResolvedValueOnce([{ affectedRows: 1 }]).mockResolvedValueOnce([[tarefa]]), getConnection: vi.fn() };
    const encontrada = await criarRepositorioUploadsPendentes(pool).reclamar();
    expect(encontrada).toMatchObject({ foto: tarefa.foto, miniatura: tarefa.miniatura });
    expect(encontrada.reservaToken).toMatch(/^[a-f0-9-]{36}$/i);
    expect(pool.execute.mock.calls[0][0]).toContain('proximaTentativaEm <= NOW()');
  });

  it('limpa somente os caminhos do upload, mantendo fotos não relacionadas', async () => {
    const { diario, fotos, servico } = simular();
    expect(await servico.executarLote()).toEqual({ reclamadas: 1, concluidas: 1, reagendadas: 0 });
    expect(fotos.apagarCaminhos).toHaveBeenCalledWith(7, [tarefa.foto, tarefa.miniatura]);
    expect(diario.reagendar).not.toHaveBeenCalled();
  });

  it('falha no Storage: reagenda sem eliminar a tarefa', async () => {
    const { diario, servico } = simular({ falha: true });
    expect(await servico.executarLote()).toEqual({ reclamadas: 1, concluidas: 0, reagendadas: 1 });
    expect(diario.reagendar).toHaveBeenCalledWith('abc', 'token');
  });

  it('o processamento bloqueia o utilizador e a tarefa antes de apagar no Storage', async () => {
    const ordem = [];
    const ligacao = {
      beginTransaction: vi.fn(async () => ordem.push('begin')),
      execute: vi.fn(async (sql) => {
        if (sql.includes('FROM Utilizador')) { ordem.push('user-lock'); return [[{ idUtilizador: 7 }]]; }
        if (sql.includes('SELECT foto')) { ordem.push('task-lock'); return [[tarefa]]; }
        if (sql.includes('DELETE FROM UploadFotoPendente')) { ordem.push('delete'); return [{ affectedRows: 1 }]; }
        throw new Error('SQL inesperado');
      }),
      commit: vi.fn(async () => ordem.push('commit')),
      rollback: vi.fn(async () => ordem.push('rollback')),
      release: vi.fn(() => ordem.push('release')),
    };
    const repo = criarRepositorioUploadsPendentes({ execute: vi.fn(), getConnection: async () => ligacao });
    expect(await repo.consumir(tarefa, async (_, paths) => { ordem.push('storage'); expect(paths).toEqual([tarefa.foto, tarefa.miniatura]); })).toBe(true);
    expect(ordem).toEqual(['begin', 'user-lock', 'task-lock', 'storage', 'delete', 'commit', 'release']);
  });

  it('erro remoto durante consumir mantém tarefa na transação', async () => {
    const ligacao = {
      beginTransaction: vi.fn(async () => {}),
      execute: vi.fn(async (sql) => sql.includes('SELECT foto') ? [[tarefa]] : [[]]),
      commit: vi.fn(), rollback: vi.fn(async () => {}), release: vi.fn(),
    };
    const repo = criarRepositorioUploadsPendentes({ execute: vi.fn(), getConnection: async () => ligacao });
    await expect(repo.consumir(tarefa, async () => { throw new Error('Storage falhou'); })).rejects.toThrow('Storage falhou');
    expect(ligacao.rollback).toHaveBeenCalledOnce();
    expect(ligacao.commit).not.toHaveBeenCalled();
  });
});

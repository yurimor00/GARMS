import { describe, expect, it, vi } from 'vitest';
import { criarRepositorioUploadsPendentes } from '../src/uploadsPendentes.js';
import { protegerFotosComContaAtiva } from '../src/protecaoUploads.js';

const TAREFA = { idUpload: 'abc', idUtilizador: 7, reservaToken: 'token', foto: 'pecas/7/a.jpg', miniatura: null };

describe('SCRUM-49 Passo 222: privilegios minimos e exclusao por tarefa', () => {
  it('o upload bloqueia apenas a tarefa do diario com FOR UPDATE', async () => {
    const ligacao = { execute: vi.fn(async () => [[{ idUpload: 'abc' }]]) };
    const repo = criarRepositorioUploadsPendentes({ execute: vi.fn(), getConnection: vi.fn() });
    expect(await repo.bloquear(ligacao, 'abc')).toBe(true);
    expect(ligacao.execute).toHaveBeenCalledWith(
      expect.stringMatching(/FROM UploadFotoPendente.*reservaToken IS NULL FOR UPDATE/), ['abc'],
    );
  });

  it('o upload aborta antes do Storage quando a tarefa ja esta reservada', async () => {
    const chamadas = [];
    const diario = {
      registar: vi.fn(async () => 'abc'),
      bloquear: vi.fn(async () => { chamadas.push('bloquear'); return false; }),
      confirmar: vi.fn(),
      adiantar: vi.fn(async () => true),
    };
    const ligacao = {
      beginTransaction: vi.fn(async () => {}),
      execute: vi.fn(async (sql) => [sql.includes('FOR SHARE') ? [{ idUtilizador: 7 }] : []]),
      commit: vi.fn(), rollback: vi.fn(async () => {}), release: vi.fn(),
    };
    const guardar = vi.fn(async () => ({ foto: 'x', url: 'y' }));
    const protegidas = protegerFotosComContaAtiva({ guardar }, { getConnection: async () => ligacao }, { diario });
    await expect(protegidas.guardar(7, 'avatar', { formato: 'jpeg' })).rejects.toThrow(/bloquear o diario/);
    expect(guardar).not.toHaveBeenCalled();
    expect(diario.adiantar).toHaveBeenCalledWith('abc');
    expect(diario.confirmar).not.toHaveBeenCalled();
    expect(ligacao.rollback).toHaveBeenCalledOnce();
  });

  it('o sucesso so acontece depois de libertar o bloqueio e confirmar o diario', async () => {
    const ordem = [];
    const diario = {
      registar: vi.fn(async () => { ordem.push('registar'); return 'abc'; }),
      bloquear: vi.fn(async () => { ordem.push('task-lock'); return true; }),
      confirmar: vi.fn(async () => { ordem.push('confirmar'); return true; }),
      adiantar: vi.fn(),
    };
    const ligacao = {
      beginTransaction: vi.fn(async () => ordem.push('begin')),
      execute: vi.fn(async (sql) => [sql.includes('FOR SHARE') ? [{ idUtilizador: 7 }] : []]),
      commit: vi.fn(async () => ordem.push('commit')),
      rollback: vi.fn(), release: vi.fn(() => ordem.push('release')),
    };
    const guardar = vi.fn(async (_id, _tipo, _imagem, plano) => {
      ordem.push('storage'); return { foto: plano.foto, url: 'https://exemplo.invalid/' };
    });
    const protegidas = protegerFotosComContaAtiva({ guardar }, { getConnection: async () => ligacao }, { diario });
    await expect(protegidas.guardar(7, 'avatar', { formato: 'jpeg' })).resolves.toHaveProperty('foto');
    expect(ordem).toEqual(['begin', 'registar', 'task-lock', 'storage', 'commit', 'confirmar', 'release']);
    expect(diario.bloquear).toHaveBeenCalledWith(ligacao, 'abc');
  });

  it('sem bloquear() no diario a protecao falha fechada ao arrancar', () => {
    expect(() => protegerFotosComContaAtiva({ guardar() {} }, { getConnection() {} }, {
      diario: { registar() {}, confirmar() {}, adiantar() {} },
    })).toThrow(/incompleto/);
  });

  it('o worker detem FOR SHARE da conta e FOR UPDATE da propria tarefa', async () => {
    const sql = [];
    const ligacao = {
      beginTransaction: vi.fn(async () => {}),
      execute: vi.fn(async (comando) => {
        sql.push(comando);
        if (comando.includes('FROM Utilizador')) return [[{ idUtilizador: 7 }]];
        if (comando.includes('SELECT foto')) return [[TAREFA]];
        if (comando.includes('DELETE FROM UploadFotoPendente')) return [{ affectedRows: 1 }];
        throw new Error(`SQL inesperado: ${comando}`);
      }),
      commit: vi.fn(async () => {}), rollback: vi.fn(), release: vi.fn(),
    };
    const repo = criarRepositorioUploadsPendentes({ execute: vi.fn(), getConnection: async () => ligacao });
    expect(await repo.consumir(TAREFA, async () => {})).toBe(true);
    expect(sql[0]).toMatch(/FROM Utilizador.*FOR SHARE/);
    expect(sql[1]).toMatch(/FROM UploadFotoPendente[\s\S]*FOR UPDATE/);
    expect(sql[2]).toMatch(/DELETE FROM UploadFotoPendente/);
  });

  it('se o worker nao obtiver reserva valida nao apaga fotos', async () => {
    const apagar = vi.fn();
    const ligacao = {
      beginTransaction: vi.fn(async () => {}),
      execute: vi.fn(async (sql) => sql.includes('FROM Utilizador') ? [[{ idUtilizador: 7 }]] : [[]]),
      commit: vi.fn(), rollback: vi.fn(async () => {}), release: vi.fn(),
    };
    const repo = criarRepositorioUploadsPendentes({ execute: vi.fn(), getConnection: async () => ligacao });
    expect(await repo.consumir(TAREFA, apagar)).toBe(false);
    expect(apagar).not.toHaveBeenCalled();
    expect(ligacao.rollback).toHaveBeenCalledOnce();
  });
});

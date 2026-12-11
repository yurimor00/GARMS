// SCRUM-99 (PER-08): DELETE /users/{idUtilizador} da User SAPI, com repositórios falsos (sem MySQL),
// e o SQL do repositório com um pool falso. Códigos de estado de contracts/user-sapi.yaml.
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { criarLogger } from '@garms/common';
import { criarApp } from '../src/app.js';
import { criarRepositorioUtilizadores } from '../src/utilizadores.js';

const logger = criarLogger({ servico: 'user-sapi', nivel: 'silent' });
const CHAVE = 'chave-de-teste';

function montar(eliminar = vi.fn(async () => true)) {
  const utilizadores = { procurarPorAuthSub: vi.fn(), obterPorId: vi.fn(), criar: vi.fn(), alterar: vi.fn(), eliminar };
  const preferencias = { obter: vi.fn(), substituirEstilos: vi.fn(), alterar: vi.fn() };
  const app = criarApp({ logger, chaveInterna: CHAVE, utilizadores, preferencias });
  return { app, eliminar };
}

describe('DELETE /users/{idUtilizador} (PER-08)', () => {
  it('204 sem corpo quando o utilizador é apagado', async () => {
    const { app, eliminar } = montar();
    const res = await request(app).delete('/api/v1/users/7').set('X-Internal-Api-Key', CHAVE);
    expect(res.status).toBe(204);
    expect(res.text).toBe('');
    expect(eliminar).toHaveBeenCalledWith(7);
  });

  it('404 se o utilizador já não existir', async () => {
    const { app } = montar(vi.fn(async () => false));
    const res = await request(app).delete('/api/v1/users/7').set('X-Internal-Api-Key', CHAVE);
    expect(res.status).toBe(404);
    expect(res.body.codigo).toBe('NAO_ENCONTRADO');
  });

  it('422 com um id que não é um inteiro ≥ 1, sem apagar nada', async () => {
    const { app, eliminar } = montar();
    const res = await request(app).delete('/api/v1/users/abc').set('X-Internal-Api-Key', CHAVE);
    expect(res.status).toBe(422);
    expect(eliminar).not.toHaveBeenCalled();
  });

  it('401 sem a chave interna (regra 1)', async () => {
    const { app, eliminar } = montar();
    const res = await request(app).delete('/api/v1/users/7');
    expect(res.status).toBe(401);
    expect(eliminar).not.toHaveBeenCalled();
  });
});


describe('repositório: eliminar', () => {
  function montarRepositorio({ linhasApagadas = 1, falhaInsercao = false } = {}) {
    const ligacao = {
      beginTransaction: vi.fn(async () => {}),
      execute: vi.fn(async (sql) => {
        if (sql.startsWith('DELETE FROM Utilizador')) {
          return [{ affectedRows: linhasApagadas }];
        }

        if (sql.startsWith('INSERT INTO LimpezaFotosPendente')) {
          if (falhaInsercao) {
            throw new Error('Falha ao registar limpeza pendente');
          }
          return [{ affectedRows: 1 }];
        }

        throw new Error(`SQL inesperado: ${sql}`);
      }),
      commit: vi.fn(async () => {}),
      rollback: vi.fn(async () => {}),
      release: vi.fn(),
    };

    const pool = {
      getConnection: vi.fn(async () => ligacao),
    };

    return {
      repositorio: criarRepositorioUtilizadores(pool),
      ligacao,
    };
  }

  it('elimina a conta e regista a limpeza na mesma transação', async () => {
    const { repositorio, ligacao } = montarRepositorio();

    expect(await repositorio.eliminar(7)).toBe(true);

    expect(ligacao.beginTransaction).toHaveBeenCalledOnce();

    expect(ligacao.execute).toHaveBeenNthCalledWith(
      1,
      'DELETE FROM Utilizador WHERE idUtilizador = ?',
      [7],
    );

    expect(ligacao.execute).toHaveBeenNthCalledWith(
      2,
      'INSERT INTO LimpezaFotosPendente (idUtilizador) VALUES (?)',
      [7],
    );

    expect(ligacao.commit).toHaveBeenCalledOnce();
    expect(ligacao.rollback).not.toHaveBeenCalled();
    expect(ligacao.release).toHaveBeenCalledOnce();
  });

  it('não cria tarefa quando o utilizador não existe', async () => {
    const { repositorio, ligacao } = montarRepositorio({
      linhasApagadas: 0,
    });

    expect(await repositorio.eliminar(7)).toBe(false);

    expect(ligacao.execute).toHaveBeenCalledOnce();
    expect(ligacao.commit).toHaveBeenCalledOnce();
    expect(ligacao.release).toHaveBeenCalledOnce();
  });

  it('reverte a transação quando o registo da limpeza falha', async () => {
    const { repositorio, ligacao } = montarRepositorio({
      falhaInsercao: true,
    });

    await expect(repositorio.eliminar(7)).rejects.toThrow(
      'Falha ao registar limpeza pendente',
    );

    expect(ligacao.rollback).toHaveBeenCalledOnce();
    expect(ligacao.commit).not.toHaveBeenCalled();
    expect(ligacao.release).toHaveBeenCalledOnce();
  });
});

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
  it('DELETE parametrizado; true se apagou uma linha, false se não havia', async () => {
    const pool = { execute: vi.fn(async () => [{ affectedRows: 1 }]) };
    const repositorio = criarRepositorioUtilizadores(pool);
    expect(await repositorio.eliminar(7)).toBe(true);
    expect(pool.execute).toHaveBeenCalledWith('DELETE FROM Utilizador WHERE idUtilizador = ?', [7]);

    pool.execute.mockResolvedValueOnce([{ affectedRows: 0 }]);
    expect(await repositorio.eliminar(7)).toBe(false);
  });
});
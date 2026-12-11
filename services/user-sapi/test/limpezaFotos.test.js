
import { describe, expect, it, vi } from 'vitest';
import { criarRepositorioLimpezaFotos } from '../src/limpezaFotos.js';

function montar() {
  const pool = {
    execute: vi.fn(),
  };

  return {
    pool,
    repositorio: criarRepositorioLimpezaFotos(pool),
  };
}

describe('SCRUM-49: tarefas persistentes de limpeza de fotografias', () => {
  it('reclama uma tarefa disponível e devolve um token único', async () => {
    const { pool, repositorio } = montar();

    pool.execute
      .mockResolvedValueOnce([{ affectedRows: 1 }])
      .mockResolvedValueOnce([[{
        idUtilizador: 7,
        tentativas: 1,
      }]]);

    const tarefa = await repositorio.reclamar();

    expect(tarefa).toMatchObject({
      idUtilizador: 7,
      tentativas: 1,
    });

    expect(tarefa.reservaToken).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );

    expect(pool.execute).toHaveBeenCalledTimes(2);

    const [sqlReserva, parametrosReserva] = pool.execute.mock.calls[0];
    expect(sqlReserva).toContain('UPDATE LimpezaFotosPendente');
    expect(sqlReserva).toContain('reservadoAte <= NOW()');
    expect(sqlReserva).toContain('LIMIT 1');
    expect(parametrosReserva).toEqual([tarefa.reservaToken]);

    const [sqlConsulta, parametrosConsulta] = pool.execute.mock.calls[1];
    expect(sqlConsulta).toContain('WHERE reservaToken = ?');
    expect(parametrosConsulta).toEqual([tarefa.reservaToken]);
  });

  it('devolve null quando não há tarefas disponíveis', async () => {
    const { pool, repositorio } = montar();

    pool.execute.mockResolvedValueOnce([{ affectedRows: 0 }]);

    expect(await repositorio.reclamar()).toBeNull();
    expect(pool.execute).toHaveBeenCalledOnce();
  });

  it('não aceita uma reserva cujo registo não foi recuperado', async () => {
    const { pool, repositorio } = montar();

    pool.execute
      .mockResolvedValueOnce([{ affectedRows: 1 }])
      .mockResolvedValueOnce([[]]);

    await expect(repositorio.reclamar()).rejects.toThrow(
      'Não foi possível recuperar a tarefa reservada',
    );
  });

  it('conclui uma tarefa quando o token corresponde', async () => {
    const { pool, repositorio } = montar();

    pool.execute.mockResolvedValueOnce([{ affectedRows: 1 }]);

    expect(await repositorio.concluir(7, 'token-correto')).toBe(true);

    const [sql, parametros] = pool.execute.mock.calls[0];
    expect(sql).toContain('DELETE FROM LimpezaFotosPendente');
    expect(sql).toContain('reservaToken = ?');
    expect(sql).toContain('AND reservadoAte > NOW()');
    expect(parametros).toEqual([7, 'token-correto']);
  });

  it('não conclui uma tarefa com um token incorreto ou expirado e substituído', async () => {
    const { pool, repositorio } = montar();

    pool.execute.mockResolvedValueOnce([{ affectedRows: 0 }]);

    expect(await repositorio.concluir(7, 'token-antigo')).toBe(false);
  });

  it('reagenda uma falha e liberta a reserva', async () => {
    const { pool, repositorio } = montar();

    pool.execute.mockResolvedValueOnce([{ affectedRows: 1 }]);

    expect(await repositorio.reagendar(7, 'token-correto')).toBe(true);

    const [sql, parametros] = pool.execute.mock.calls[0];

    expect(sql).toContain('UPDATE LimpezaFotosPendente');
    expect(sql).toContain('proximaTentativaEm');
    expect(sql).toContain('LEAST(');
    expect(sql).toContain('reservaToken = NULL');
    expect(sql).toContain('reservadoAte = NULL');
    expect(sql).toContain('AND reservaToken = ?');
    expect(sql).toContain('AND reservadoAte > NOW()');
    expect(parametros).toEqual([7, 'token-correto']);
  });

  it('não reagenda uma tarefa com um token inválido', async () => {
    const { pool, repositorio } = montar();

    pool.execute.mockResolvedValueOnce([{ affectedRows: 0 }]);

    expect(await repositorio.reagendar(7, 'token-antigo')).toBe(false);
  });

  it('propaga os erros do MySQL', async () => {
    const { pool, repositorio } = montar();

    pool.execute.mockRejectedValueOnce(new Error('MySQL indisponível'));

    await expect(repositorio.reclamar()).rejects.toThrow(
      'MySQL indisponível',
    );
  });
});

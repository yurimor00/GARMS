// SCRUM49_PASSO214_ADAPTADO

import { describe, expect, it, vi } from 'vitest';
import { adaptarPoolTransacional, adaptarLigacaoTransacional, chamadasSemGuarda } from './suporte-transacoes.js';
import { criarRepositorioEliminacoesConta } from '../src/eliminacoesConta.js';

const AUTH_SUB = 'auth0|sara';

function montar() {
  const pool = {
    execute: vi.fn(),
  };

  return {
    pool,
    repositorio: criarRepositorioEliminacoesConta(adaptarPoolTransacional(pool)),
  };
}

function erroDuplicado() {
  return Object.assign(new Error('Duplicate entry'), {
    code: 'ER_DUP_ENTRY',
  });
}

describe('SCRUM-49: eliminações de conta pendentes', () => {
  it('regista uma intenção de eliminação válida', async () => {
    const { pool, repositorio } = montar();

    pool.execute
      .mockResolvedValueOnce([{ affectedRows: 1 }])
      .mockResolvedValueOnce([[
        { idUtilizador: 7, authSub: AUTH_SUB },
      ]]);

    expect(await repositorio.registar(7, AUTH_SUB)).toEqual({
      idUtilizador: 7,
    });

    expect(pool.execute).toHaveBeenCalledTimes(2);

    const [sqlInsercao, parametros] = pool.execute.mock.calls[0];

    expect(sqlInsercao).toContain('INSERT INTO EliminacaoContaPendente');
    expect(sqlInsercao).toContain('FROM Utilizador');
    expect(sqlInsercao).toContain('AND authSub = ?');
    expect(parametros).toEqual([7, AUTH_SUB]);
  });

  it('aceita registar novamente a mesma intenção', async () => {
    const { pool, repositorio } = montar();

    pool.execute
      .mockRejectedValueOnce(erroDuplicado())
      .mockResolvedValueOnce([[
        { idUtilizador: 7, authSub: AUTH_SUB },
      ]]);

    await expect(
      repositorio.registar(7, AUTH_SUB),
    ).resolves.toEqual({ idUtilizador: 7 });
  });

  it('mantém a intenção mesmo depois de desaparecer o utilizador', async () => {
    const { pool, repositorio } = montar();

    // O INSERT ... SELECT não encontra o utilizador.
    // A intenção já existe e continua guardada.
    pool.execute
      .mockResolvedValueOnce([{ affectedRows: 0 }])
      .mockResolvedValueOnce([[
        { idUtilizador: 7, authSub: AUTH_SUB },
      ]]);

    await expect(
      repositorio.registar(7, AUTH_SUB),
    ).resolves.toEqual({ idUtilizador: 7 });
  });

  it('devolve 404 quando não existe utilizador nem intenção', async () => {
    const { pool, repositorio } = montar();

    pool.execute
      .mockResolvedValueOnce([{ affectedRows: 0 }])
      .mockResolvedValueOnce([[]]);

    await expect(
      repositorio.registar(99, AUTH_SUB),
    ).rejects.toMatchObject({ estado: 404 });
  });

  it('rejeita uma intenção pertencente a outra identidade', async () => {
    const { pool, repositorio } = montar();

    pool.execute
      .mockRejectedValueOnce(erroDuplicado())
      .mockResolvedValueOnce([[
        { idUtilizador: 7, authSub: 'auth0|outra' },
      ]]);

    await expect(
      repositorio.registar(7, AUTH_SUB),
    ).rejects.toMatchObject({
      estado: 409,
      codigo: 'ELIMINACAO_CONFLITANTE',
    });
  });

  it('não oculta falhas reais do MySQL', async () => {
    const { pool, repositorio } = montar();

    pool.execute.mockRejectedValueOnce(
      new Error('MySQL indisponível'),
    );

    await expect(
      repositorio.registar(7, AUTH_SUB),
    ).rejects.toThrow('MySQL indisponível');

    expect(pool.execute).toHaveBeenCalledOnce();
  });

  describe('SCRUM-49: reserva de eliminacoes pendentes', () => {
    it('reclama uma eliminacao disponivel com token unico', async () => {
      const { pool, repositorio } = montar();

      pool.execute
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([[
          {
            idUtilizador: 7,
            authSub: AUTH_SUB,
            tentativas: 1,
          },
        ]]);

      const tarefa = await repositorio.reclamar();

      expect(tarefa).toMatchObject({
        idUtilizador: 7,
        authSub: AUTH_SUB,
        tentativas: 1,
      });

      expect(tarefa.reservaToken).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
      );

      expect(pool.execute).toHaveBeenCalledTimes(2);

      const [sqlReserva, parametrosReserva] = pool.execute.mock.calls[0];

      expect(sqlReserva).toContain('UPDATE EliminacaoContaPendente');
      expect(sqlReserva).toContain('reservadoAte <= NOW()');
      expect(sqlReserva).toContain('tentativas = tentativas + 1');
      expect(sqlReserva).toContain('LIMIT 1');
      expect(parametrosReserva).toEqual([tarefa.reservaToken]);

      const [sqlConsulta, parametrosConsulta] = pool.execute.mock.calls[1];

      expect(sqlConsulta).toContain('WHERE reservaToken = ?');
      expect(parametrosConsulta).toEqual([tarefa.reservaToken]);
    });

    it('devolve null quando nao existem eliminacoes disponiveis', async () => {
      const { pool, repositorio } = montar();

      pool.execute
        .mockResolvedValueOnce([{ affectedRows: 0 }])
        .mockResolvedValueOnce([{ affectedRows: 0 }]);

      expect(await repositorio.reclamar()).toBeNull();
      expect(pool.execute).toHaveBeenCalledTimes(2);
      expect(pool.execute.mock.calls[1][0]).toContain('DELETE FROM BloqueioIdentidadeEliminada');
    });

    it('rejeita quando a tarefa reservada nao pode ser recuperada', async () => {
      const { pool, repositorio } = montar();

      pool.execute
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([[]]);

      await expect(repositorio.reclamar()).rejects.toThrow(
        'Nao foi possivel recuperar a eliminacao de conta reservada.',
      );
    });

    it('propaga erros do MySQL durante a reserva', async () => {
      const { pool, repositorio } = montar();

      pool.execute.mockRejectedValueOnce(
        new Error('MySQL indisponivel'),
      );

      await expect(repositorio.reclamar()).rejects.toThrow(
        'MySQL indisponivel',
      );
    });


    describe('SCRUM-49: conclusao e reagendamento de eliminacoes', () => {
      it('conclui uma tarefa apenas com reserva valida e utilizador ausente', async () => {
        const { pool, repositorio } = montar();

        pool.execute
          .mockResolvedValueOnce([[{ authSub: AUTH_SUB }]])
          .mockResolvedValueOnce([[]])
          .mockResolvedValueOnce([{ affectedRows: 1 }])
          .mockResolvedValueOnce([{ affectedRows: 1 }]);

        expect(await repositorio.concluir(7, 'token-valido')).toBe(true);

        expect(pool.execute.mock.calls[2][0]).toContain('INSERT INTO BloqueioIdentidadeEliminada');
        expect(pool.execute.mock.calls[2][1]).toEqual([AUTH_SUB]);
        const [sql, parametros] = pool.execute.mock.calls[3];

        expect(sql).toContain('DELETE FROM EliminacaoContaPendente');
        expect(sql).toContain('AND reservaToken = ?');
        expect(sql).toContain('AND reservadoAte > NOW()');
        expect(sql).toContain('NOT EXISTS');
        expect(sql).toContain('FROM Utilizador');
        expect(parametros).toEqual([7, 'token-valido', 7]);
      });

      it('nao conclui uma tarefa quando as condicoes nao sao cumpridas', async () => {
        const { pool, repositorio } = montar();

        pool.execute.mockResolvedValueOnce([[]]);

        expect(await repositorio.concluir(7, 'token-invalido')).toBe(false);
        expect(pool.execute).toHaveBeenCalledOnce();
      });

      it('reagenda a tarefa com atraso exponencial e liberta a reserva', async () => {
        const { pool, repositorio } = montar();

        pool.execute.mockResolvedValueOnce([{ affectedRows: 1 }]);

        expect(await repositorio.reagendar(7, 'token-valido')).toBe(true);

        const [sql, parametros] = pool.execute.mock.calls[0];

        expect(sql).toContain('UPDATE EliminacaoContaPendente');
        expect(sql).toContain('proximaTentativaEm');
        expect(sql).toContain('LEAST(');
        expect(sql).toContain('POW(');
        expect(sql).toContain('reservaToken = NULL');
        expect(sql).toContain('reservadoAte = NULL');
        expect(sql).toContain('AND reservaToken = ?');
        expect(sql).toContain('AND reservadoAte > NOW()');
        expect(parametros).toEqual([7, 'token-valido']);
      });

      it('nao reagenda uma tarefa com reserva invalida', async () => {
        const { pool, repositorio } = montar();

        pool.execute.mockResolvedValueOnce([{ affectedRows: 0 }]);

        expect(await repositorio.reagendar(7, 'token-antigo')).toBe(false);
      });

      it('propaga erros MySQL durante a conclusao', async () => {
        const { pool, repositorio } = montar();

        pool.execute.mockRejectedValueOnce(
          new Error('Falha ao concluir eliminacao'),
        );

        await expect(
          repositorio.concluir(7, 'token-valido'),
        ).rejects.toThrow('Falha ao concluir eliminacao');
      });

      it('propaga erros MySQL durante o reagendamento', async () => {
        const { pool, repositorio } = montar();

        pool.execute.mockRejectedValueOnce(
          new Error('Falha ao reagendar eliminacao'),
        );

        await expect(
          repositorio.reagendar(7, 'token-valido'),
        ).rejects.toThrow('Falha ao reagendar eliminacao');
      });
    });

  });
});

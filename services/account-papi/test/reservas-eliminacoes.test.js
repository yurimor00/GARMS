import { describe, expect, it, vi } from 'vitest';
import { criarServicoEliminacoesConta } from '../src/eliminacoesConta.js';

const TAREFA = { idUtilizador: 7, authSub: 'auth0|teste-7', reservaToken: 'token-7' };

function montar() {
  const userSapi = {
    reclamarEliminacaoConta: vi.fn().mockResolvedValueOnce(TAREFA).mockResolvedValue(null),
    eliminar: vi.fn().mockResolvedValue(true),
    concluirEliminacaoConta: vi.fn().mockResolvedValue(undefined),
    reagendarEliminacaoConta: vi.fn().mockResolvedValue(undefined),
  };
  const auth0 = { configurado: true, eliminarUtilizador: vi.fn().mockResolvedValue(undefined) };
  const eventos = { publicar: vi.fn().mockResolvedValue({ eventId: 'confirmado' }) };
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { userSapi, auth0, eventos, logger, servico: criarServicoEliminacoesConta({ userSapi, auth0, eventos, logger }) };
}

describe('SCRUM-49: reservas de tarefas não podem produzir falsos sucessos', () => {
  it('uma conclusão explicitamente false é reagendada, sem contar como concluída', async () => {
    const { userSapi, servico } = montar();
    userSapi.concluirEliminacaoConta.mockResolvedValueOnce(false);
    await expect(servico.executarLote()).resolves.toEqual({ reclamadas: 1, concluidas: 0, reagendadas: 1 });
    expect(userSapi.reagendarEliminacaoConta).toHaveBeenCalledWith(7, 'token-7');
  });

  it('uma reserva perdida que nem pode ser reagendada falha de forma visível', async () => {
    const { userSapi, auth0, logger, servico } = montar();
    auth0.eliminarUtilizador.mockRejectedValueOnce(new Error('Auth0 falhou'));
    userSapi.reagendarEliminacaoConta.mockResolvedValueOnce(false);
    await expect(servico.executarLote()).rejects.toThrow(/não permite reagendamento/);
    expect(logger.error).toHaveBeenCalledOnce();
  });

  it('204 convertido em undefined pelo cliente HTTP continua a ser sucesso', async () => {
    const { servico } = montar();
    await expect(servico.executarLote()).resolves.toEqual({ reclamadas: 1, concluidas: 1, reagendadas: 0 });
  });
});

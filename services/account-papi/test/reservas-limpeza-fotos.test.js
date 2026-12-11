import { describe, expect, it, vi } from 'vitest';
import { criarServicoLimpezaFotos } from '../src/limpezaFotos.js';

function montar() {
  const userSapi = {
    reclamarLimpezaFotos: vi.fn().mockResolvedValueOnce({ idUtilizador: 7, reservaToken: 'token-7' }).mockResolvedValue(null),
    concluirLimpezaFotos: vi.fn().mockResolvedValue(undefined),
    reagendarLimpezaFotos: vi.fn().mockResolvedValue(undefined),
  };
  const wardrobeSapi = { apagarFotosDoUtilizador: vi.fn().mockResolvedValue(undefined) };
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { userSapi, wardrobeSapi, logger, servico: criarServicoLimpezaFotos({ userSapi, wardrobeSapi, logger }) };
}

describe('SCRUM-49: limpeza de fotos e reservas expiradas', () => {
  it('conclusão false não conta como tarefa concluída', async () => {
    const { servico, userSapi, logger } = montar();
    userSapi.concluirLimpezaFotos.mockResolvedValueOnce(false);
    await expect(servico.executarLote()).rejects.toThrow(/deixou de estar válida/);
    expect(logger.info).not.toHaveBeenCalled();
  });

  it('reagendamento false após falha do Storage não é apresentado como sucesso', async () => {
    const { servico, userSapi, wardrobeSapi } = montar();
    wardrobeSapi.apagarFotosDoUtilizador.mockRejectedValueOnce(new Error('Timeout do Storage'));
    userSapi.reagendarLimpezaFotos.mockResolvedValueOnce(false);
    await expect(servico.executarLote()).rejects.toThrow(/não permite reagendamento/);
  });

  it('o cliente HTTP atual pode devolver undefined em 204 sem regressão', async () => {
    const { servico } = montar();
    await expect(servico.executarLote()).resolves.toEqual({ reclamadas: 1, concluidas: 1, reagendadas: 0 });
  });
});

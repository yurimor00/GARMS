
import { describe, expect, it, vi } from 'vitest';
import { criarServicoLimpezaFotos } from '../src/limpezaFotos.js';

const TAREFA = {
  idUtilizador: 7,
  reservaToken: 'token-7',
  tentativas: 1,
};

function montar({ userSapi: substituirUserSapi = {}, wardrobeSapi: substituirWardrobeSapi } = {}) {
  const userSapi = {
    reclamarLimpezaFotos: vi.fn(async () => null),
    concluirLimpezaFotos: vi.fn(async () => {}),
    reagendarLimpezaFotos: vi.fn(async () => {}),
    ...substituirUserSapi,
  };

  const wardrobeSapi = substituirWardrobeSapi === undefined
    ? { apagarFotosDoUtilizador: vi.fn(async () => {}) }
    : substituirWardrobeSapi;

  const logger = {
    info: vi.fn(),
    warn: vi.fn(),
  };

  const servico = criarServicoLimpezaFotos({
    userSapi,
    wardrobeSapi,
    logger,
  });

  return { servico, userSapi, wardrobeSapi, logger };
}

describe('SCRUM-49: processador persistente de limpeza de fotografias', () => {
  it('não reclama tarefas quando a Wardrobe SAPI está indisponível', async () => {
    const { servico, userSapi } = montar({
      wardrobeSapi: null,
    });

    await expect(servico.executarLote()).rejects.toMatchObject({
      estado: 503,
    });

    expect(userSapi.reclamarLimpezaFotos).not.toHaveBeenCalled();
  });

  it('termina sem alterações quando não existem tarefas disponíveis', async () => {
    const { servico, userSapi, wardrobeSapi } = montar();

    await expect(servico.executarLote()).resolves.toEqual({
      reclamadas: 0,
      concluidas: 0,
      reagendadas: 0,
    });

    expect(userSapi.reclamarLimpezaFotos).toHaveBeenCalledOnce();
    expect(wardrobeSapi.apagarFotosDoUtilizador).not.toHaveBeenCalled();
    expect(userSapi.concluirLimpezaFotos).not.toHaveBeenCalled();
  });

  it('conclui uma tarefa apenas após sucesso na Wardrobe SAPI', async () => {
    const { servico, userSapi, wardrobeSapi } = montar();

    userSapi.reclamarLimpezaFotos
      .mockResolvedValueOnce(TAREFA)
      .mockResolvedValueOnce(null);

    await expect(servico.executarLote()).resolves.toEqual({
      reclamadas: 1,
      concluidas: 1,
      reagendadas: 0,
    });

    expect(wardrobeSapi.apagarFotosDoUtilizador).toHaveBeenCalledWith(7);
    expect(userSapi.concluirLimpezaFotos).toHaveBeenCalledWith(
      7,
      'token-7',
    );
    expect(userSapi.reagendarLimpezaFotos).not.toHaveBeenCalled();

    expect(
      wardrobeSapi.apagarFotosDoUtilizador.mock.invocationCallOrder[0],
    ).toBeLessThan(
      userSapi.concluirLimpezaFotos.mock.invocationCallOrder[0],
    );
  });

  it('reagenda a tarefa quando o Supabase falha', async () => {
    const { servico, userSapi, wardrobeSapi } = montar();

    userSapi.reclamarLimpezaFotos
      .mockResolvedValueOnce(TAREFA)
      .mockResolvedValueOnce(null);

    wardrobeSapi.apagarFotosDoUtilizador.mockRejectedValueOnce(
      new Error('Supabase indisponível'),
    );

    await expect(servico.executarLote()).resolves.toEqual({
      reclamadas: 1,
      concluidas: 0,
      reagendadas: 1,
    });

    expect(userSapi.reagendarLimpezaFotos).toHaveBeenCalledWith(
      7,
      'token-7',
    );
    expect(userSapi.concluirLimpezaFotos).not.toHaveBeenCalled();
  });

  it('propaga a falha quando não consegue reagendar', async () => {
    const { servico, userSapi, wardrobeSapi } = montar();

    userSapi.reclamarLimpezaFotos.mockResolvedValueOnce(TAREFA);

    wardrobeSapi.apagarFotosDoUtilizador.mockRejectedValueOnce(
      new Error('Supabase indisponível'),
    );

    userSapi.reagendarLimpezaFotos.mockRejectedValueOnce(
      new Error('MySQL indisponível'),
    );

    await expect(servico.executarLote()).rejects.toThrow(
      'MySQL indisponível',
    );

    expect(userSapi.concluirLimpezaFotos).not.toHaveBeenCalled();
  });

  it('não considera concluída uma limpeza cuja confirmação falhou', async () => {
    const { servico, userSapi, wardrobeSapi } = montar();

    userSapi.reclamarLimpezaFotos.mockResolvedValueOnce(TAREFA);

    userSapi.concluirLimpezaFotos.mockRejectedValueOnce(
      new Error('Falha ao confirmar tarefa'),
    );

    await expect(servico.executarLote()).rejects.toThrow(
      'Falha ao confirmar tarefa',
    );

    expect(wardrobeSapi.apagarFotosDoUtilizador).toHaveBeenCalledWith(7);
    expect(userSapi.reagendarLimpezaFotos).not.toHaveBeenCalled();
  });

  it('continua o lote quando uma tarefa falha mas é reagendada', async () => {
    const segundaTarefa = {
      idUtilizador: 8,
      reservaToken: 'token-8',
      tentativas: 1,
    };

    const { servico, userSapi, wardrobeSapi } = montar();

    userSapi.reclamarLimpezaFotos
      .mockResolvedValueOnce(TAREFA)
      .mockResolvedValueOnce(segundaTarefa)
      .mockResolvedValueOnce(null);

    wardrobeSapi.apagarFotosDoUtilizador
      .mockRejectedValueOnce(new Error('Falha temporária'))
      .mockResolvedValueOnce();

    await expect(servico.executarLote()).resolves.toEqual({
      reclamadas: 2,
      concluidas: 1,
      reagendadas: 1,
    });

    expect(userSapi.reagendarLimpezaFotos).toHaveBeenCalledWith(
      7,
      'token-7',
    );
    expect(userSapi.concluirLimpezaFotos).toHaveBeenCalledWith(
      8,
      'token-8',
    );
  });

  it('limita o processamento a dez tarefas por execução', async () => {
    const { servico, userSapi, wardrobeSapi } = montar();

    for (let id = 1; id <= 12; id++) {
      userSapi.reclamarLimpezaFotos.mockResolvedValueOnce({
        idUtilizador: id,
        reservaToken: `token-${id}`,
        tentativas: 1,
      });
    }

    await expect(servico.executarLote()).resolves.toEqual({
      reclamadas: 10,
      concluidas: 10,
      reagendadas: 0,
    });

    expect(userSapi.reclamarLimpezaFotos).toHaveBeenCalledTimes(10);
    expect(wardrobeSapi.apagarFotosDoUtilizador).toHaveBeenCalledTimes(10);
    expect(userSapi.concluirLimpezaFotos).toHaveBeenCalledTimes(10);
  });
});

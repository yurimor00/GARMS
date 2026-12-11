import { describe, expect, it, vi } from 'vitest';
import { EVENTO_CONTA_ELIMINADA } from '../src/contas.js';
import { criarServicoEliminacoesConta } from '../src/eliminacoesConta.js';

const TOKEN = '123e4567-e89b-42d3-a456-426614174000';

const tarefa = (idUtilizador = 7) => ({
  idUtilizador,
  authSub: `auth0|utilizador-${idUtilizador}`,
  reservaToken: TOKEN,
  tentativas: 1,
});

function montar({ tarefas = [tarefa()] } = {}) {
  const fila = [...tarefas];
  const userSapi = {
    reclamarEliminacaoConta: vi.fn(async () => fila.shift() ?? null),
    eliminar: vi.fn().mockResolvedValue(true),
    concluirEliminacaoConta: vi.fn().mockResolvedValue(undefined),
    reagendarEliminacaoConta: vi.fn().mockResolvedValue(undefined),
  };
  const auth0 = {
    configurado: true,
    eliminarUtilizador: vi.fn().mockResolvedValue(undefined),
  };
  const eventos = {
    publicar: vi.fn().mockResolvedValue({ eventId: 'evento-confirmado' }),
  };
  const logger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  };
  const servico = criarServicoEliminacoesConta({ userSapi, auth0, eventos, logger });
  return { servico, userSapi, auth0, eventos, logger };
}

describe('SCRUM-49: processador de eliminacoes de contas pendentes', () => {
  it('executa Auth0, MySQL, publicacao confirmada e conclusao por ordem', async () => {
    const { servico, userSapi, auth0, eventos, logger } = montar();

    await expect(servico.executarLote()).resolves.toEqual({
      reclamadas: 1,
      concluidas: 1,
      reagendadas: 0,
    });

    expect(auth0.eliminarUtilizador).toHaveBeenCalledOnce();
    expect(auth0.eliminarUtilizador).toHaveBeenCalledWith('auth0|utilizador-7');
    expect(userSapi.eliminar).toHaveBeenCalledOnce();
    expect(userSapi.eliminar).toHaveBeenCalledWith(7);
    expect(eventos.publicar).toHaveBeenCalledOnce();
    expect(eventos.publicar).toHaveBeenCalledWith(
      EVENTO_CONTA_ELIMINADA,
      { idUtilizador: 7, data: {} },
    );
    expect(userSapi.concluirEliminacaoConta).toHaveBeenCalledOnce();
    expect(userSapi.concluirEliminacaoConta).toHaveBeenCalledWith(7, TOKEN);
    expect(userSapi.reagendarEliminacaoConta).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledOnce();

    const ordem = [
      userSapi.reclamarEliminacaoConta,
      auth0.eliminarUtilizador,
      userSapi.eliminar,
      eventos.publicar,
      userSapi.concluirEliminacaoConta,
    ].map((mock) => mock.mock.invocationCallOrder[0]);
    expect(ordem).toEqual([...ordem].sort((a, b) => a - b));
  });

  it('devolve resumo vazio sem tarefas pendentes', async () => {
    const { servico, userSapi, auth0, eventos } = montar({ tarefas: [] });

    await expect(servico.executarLote()).resolves.toEqual({
      reclamadas: 0,
      concluidas: 0,
      reagendadas: 0,
    });
    expect(userSapi.reclamarEliminacaoConta).toHaveBeenCalledOnce();
    expect(auth0.eliminarUtilizador).not.toHaveBeenCalled();
    expect(eventos.publicar).not.toHaveBeenCalled();
  });

  it('aceita a conta ja eliminada no MySQL e continua a publicar o evento', async () => {
    const { servico, userSapi, eventos } = montar();
    userSapi.eliminar.mockResolvedValueOnce(false);

    await expect(servico.executarLote()).resolves.toMatchObject({ concluidas: 1 });
    expect(eventos.publicar).toHaveBeenCalledOnce();
    expect(userSapi.concluirEliminacaoConta).toHaveBeenCalledOnce();
  });

  it('reagenda quando o Auth0 falha, sem tocar no MySQL nem publicar', async () => {
    const { servico, userSapi, auth0, eventos } = montar();
    auth0.eliminarUtilizador.mockRejectedValueOnce(new Error('Auth0 indisponivel'));

    await expect(servico.executarLote()).resolves.toEqual({
      reclamadas: 1,
      concluidas: 0,
      reagendadas: 1,
    });
    expect(userSapi.eliminar).not.toHaveBeenCalled();
    expect(eventos.publicar).not.toHaveBeenCalled();
    expect(userSapi.concluirEliminacaoConta).not.toHaveBeenCalled();
    expect(userSapi.reagendarEliminacaoConta).toHaveBeenCalledOnce();
    expect(userSapi.reagendarEliminacaoConta).toHaveBeenCalledWith(7, TOKEN);
  });

  it('reagenda se a eliminacao no MySQL falhar', async () => {
    const { servico, userSapi, eventos } = montar();
    userSapi.eliminar.mockRejectedValueOnce(new Error('MySQL indisponivel'));

    await expect(servico.executarLote()).resolves.toMatchObject({ reagendadas: 1, concluidas: 0 });
    expect(eventos.publicar).not.toHaveBeenCalled();
    expect(userSapi.reagendarEliminacaoConta).toHaveBeenCalledOnce();
    expect(userSapi.reagendarEliminacaoConta).toHaveBeenCalledWith(7, TOKEN);
  });

  it('reagenda se o broker recusar a publicacao', async () => {
    const { servico, userSapi, eventos } = montar();
    eventos.publicar.mockRejectedValueOnce(new Error('RabbitMQ nack'));

    await expect(servico.executarLote()).resolves.toMatchObject({ reagendadas: 1, concluidas: 0 });
    expect(userSapi.eliminar).toHaveBeenCalledOnce();
    expect(userSapi.concluirEliminacaoConta).not.toHaveBeenCalled();
    expect(userSapi.reagendarEliminacaoConta).toHaveBeenCalledOnce();
    expect(userSapi.reagendarEliminacaoConta).toHaveBeenCalledWith(7, TOKEN);
  });

  it('reagenda se a publicacao devolver null', async () => {
    const { servico, userSapi, eventos } = montar();
    eventos.publicar.mockResolvedValueOnce(null);

    await expect(servico.executarLote()).resolves.toMatchObject({ reagendadas: 1, concluidas: 0 });
    expect(userSapi.concluirEliminacaoConta).not.toHaveBeenCalled();
  });

  it('reagenda se a publicacao nao devolver um eventId', async () => {
    const { servico, userSapi, eventos } = montar();
    eventos.publicar.mockResolvedValueOnce({});

    await expect(servico.executarLote()).resolves.toMatchObject({ reagendadas: 1, concluidas: 0 });
    expect(userSapi.concluirEliminacaoConta).not.toHaveBeenCalled();
  });

  it('reagenda se a conclusao da tarefa falhar depois da publicacao', async () => {
    const { servico, userSapi, eventos } = montar();
    userSapi.concluirEliminacaoConta.mockRejectedValueOnce(new Error('Falha ao concluir'));

    await expect(servico.executarLote()).resolves.toMatchObject({ reagendadas: 1, concluidas: 0 });
    expect(eventos.publicar).toHaveBeenCalledOnce();
    expect(userSapi.reagendarEliminacaoConta).toHaveBeenCalledOnce();
    expect(userSapi.reagendarEliminacaoConta).toHaveBeenCalledWith(7, TOKEN);
  });

  it('nao oculta falha do proprio reagendamento', async () => {
    const { servico, userSapi, auth0, logger } = montar();
    auth0.eliminarUtilizador.mockRejectedValueOnce(new Error('Auth0 indisponivel'));
    userSapi.reagendarEliminacaoConta.mockRejectedValueOnce(new Error('MySQL indisponivel'));

    await expect(servico.executarLote()).rejects.toThrow('MySQL indisponivel');
    expect(userSapi.concluirEliminacaoConta).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledOnce();
  });

  it('continua o lote quando a primeira tarefa e reagendada', async () => {
    const { servico, userSapi, auth0 } = montar({ tarefas: [tarefa(7), tarefa(8)] });
    auth0.eliminarUtilizador.mockRejectedValueOnce(new Error('Falha temporaria'));

    await expect(servico.executarLote()).resolves.toEqual({
      reclamadas: 2,
      concluidas: 1,
      reagendadas: 1,
    });
    expect(userSapi.reagendarEliminacaoConta).toHaveBeenCalledOnce();
    expect(userSapi.reagendarEliminacaoConta).toHaveBeenCalledWith(7, TOKEN);
    expect(userSapi.concluirEliminacaoConta).toHaveBeenCalledOnce();
    expect(userSapi.concluirEliminacaoConta).toHaveBeenCalledWith(8, TOKEN);
  });

  it('respeita o limite de dez tarefas por lote', async () => {
    const { servico, userSapi } = montar({
      tarefas: Array.from({ length: 11 }, (_, i) => tarefa(i + 1)),
    });

    await expect(servico.executarLote()).resolves.toEqual({
      reclamadas: 10,
      concluidas: 10,
      reagendadas: 0,
    });
    expect(userSapi.reclamarEliminacaoConta).toHaveBeenCalledTimes(10);
    expect(userSapi.concluirEliminacaoConta).toHaveBeenCalledTimes(10);
  });

  it('rejeita dependencias obrigatorias em falta sem reclamar tarefas', async () => {
    const { userSapi, auth0, eventos, logger } = montar();
    const servico = criarServicoEliminacoesConta({
      userSapi,
      auth0: { ...auth0, configurado: false },
      eventos,
      logger,
    });

    await expect(servico.executarLote()).rejects.toThrow(/dependencias obrigatorias/);
    expect(userSapi.reclamarEliminacaoConta).not.toHaveBeenCalled();
  });

  it('rejeita um publicador sem confirmacao obrigatoria', async () => {
    const { userSapi, auth0, logger } = montar();
    const servico = criarServicoEliminacoesConta({
      userSapi,
      auth0,
      eventos: { publicarSemFalhar: vi.fn() },
      logger,
    });

    await expect(servico.executarLote()).rejects.toThrow(/dependencias obrigatorias/);
    expect(userSapi.reclamarEliminacaoConta).not.toHaveBeenCalled();
  });

  it('propaga falha ao reclamar uma tarefa, sem iniciar a eliminacao', async () => {
    const { servico, userSapi, auth0 } = montar({ tarefas: [] });
    userSapi.reclamarEliminacaoConta.mockRejectedValueOnce(new Error('User SAPI indisponivel'));

    await expect(servico.executarLote()).rejects.toThrow('User SAPI indisponivel');
    expect(auth0.eliminarUtilizador).not.toHaveBeenCalled();
  });
});

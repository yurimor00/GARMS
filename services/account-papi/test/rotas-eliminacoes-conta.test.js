import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { criarLogger } from '@garms/common';
import { criarApp } from '../src/app.js';

const CHAVE = 'chave-interna-de-testes';
const TOKEN = '123e4567-e89b-42d3-a456-426614174000';

function montar({ tarefas = [] } = {}) {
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
    publicarSemFalhar: vi.fn().mockResolvedValue({ eventId: 'outro-evento' }),
  };
  const app = criarApp({
    logger: criarLogger({ servico: 'account-papi-test', nivel: 'silent' }),
    chaveInterna: CHAVE,
    userSapi,
    auth0,
    eventos,
  });
  return { app, userSapi, auth0, eventos };
}

const tarefa = {
  idUtilizador: 7,
  authSub: 'auth0|utilizador-7',
  reservaToken: TOKEN,
  tentativas: 1,
};

const ENDPOINT = '/api/v1/jobs/account-deletions/run';

describe('SCRUM-49: execucao interna de eliminacoes pendentes', () => {
  it('rejeita pedidos sem chave interna', async () => {
    const { app, userSapi } = montar();
    const resposta = await request(app).post(ENDPOINT);
    expect(resposta.status).toBe(401);
    expect(userSapi.reclamarEliminacaoConta).not.toHaveBeenCalled();
  });

  it('rejeita pedidos com chave interna incorreta', async () => {
    const { app, userSapi } = montar();
    const resposta = await request(app)
      .post(ENDPOINT)
      .set('X-Internal-Api-Key', 'chave-errada');
    expect(resposta.status).toBe(401);
    expect(userSapi.reclamarEliminacaoConta).not.toHaveBeenCalled();
  });

  it('devolve resumo vazio quando nao existem tarefas', async () => {
    const { app, userSapi } = montar();
    const resposta = await request(app)
      .post(ENDPOINT)
      .set('X-Internal-Api-Key', CHAVE);
    expect(resposta.status).toBe(200);
    expect(resposta.body).toEqual({ reclamadas: 0, concluidas: 0, reagendadas: 0 });
    expect(userSapi.reclamarEliminacaoConta).toHaveBeenCalledOnce();
  });

  it('processa uma eliminacao e confirma o evento antes de concluir', async () => {
    const { app, userSapi, auth0, eventos } = montar({ tarefas: [tarefa] });
    const resposta = await request(app)
      .post(ENDPOINT)
      .set('X-Internal-Api-Key', CHAVE);
    expect(resposta.status).toBe(200);
    expect(resposta.body).toEqual({ reclamadas: 1, concluidas: 1, reagendadas: 0 });
    expect(auth0.eliminarUtilizador).toHaveBeenCalledWith(tarefa.authSub);
    expect(userSapi.eliminar).toHaveBeenCalledWith(tarefa.idUtilizador);
    expect(eventos.publicar).toHaveBeenCalledWith('user.deleted', {
      idUtilizador: tarefa.idUtilizador,
      data: {},
    });
    expect(userSapi.concluirEliminacaoConta).toHaveBeenCalledWith(tarefa.idUtilizador, TOKEN);
    expect(eventos.publicarSemFalhar).not.toHaveBeenCalled();
  });

  it('reagenda quando o Auth0 falha', async () => {
    const { app, userSapi, auth0, eventos } = montar({ tarefas: [tarefa] });
    auth0.eliminarUtilizador.mockRejectedValueOnce(new Error('Auth0 indisponivel'));
    const resposta = await request(app)
      .post(ENDPOINT)
      .set('X-Internal-Api-Key', CHAVE);
    expect(resposta.status).toBe(200);
    expect(resposta.body).toEqual({ reclamadas: 1, concluidas: 0, reagendadas: 1 });
    expect(userSapi.reagendarEliminacaoConta).toHaveBeenCalledWith(7, TOKEN);
    expect(userSapi.eliminar).not.toHaveBeenCalled();
    expect(eventos.publicar).not.toHaveBeenCalled();
  });

  it('reagenda quando o RabbitMQ nao confirma', async () => {
    const { app, userSapi, eventos } = montar({ tarefas: [tarefa] });
    eventos.publicar.mockRejectedValueOnce(new Error('RabbitMQ nack'));
    const resposta = await request(app)
      .post(ENDPOINT)
      .set('X-Internal-Api-Key', CHAVE);
    expect(resposta.status).toBe(200);
    expect(resposta.body).toEqual({ reclamadas: 1, concluidas: 0, reagendadas: 1 });
    expect(userSapi.reagendarEliminacaoConta).toHaveBeenCalledWith(7, TOKEN);
    expect(userSapi.concluirEliminacaoConta).not.toHaveBeenCalled();
  });
});

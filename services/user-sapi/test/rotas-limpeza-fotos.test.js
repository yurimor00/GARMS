
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { criarLogger } from '@garms/common';
import { criarApp } from '../src/app.js';

const CHAVE = 'chave-de-teste';
const TOKEN = '123e4567-e89b-42d3-a456-426614174000';

const logger = criarLogger({
  servico: 'user-sapi',
  nivel: 'silent',
});

function montar(substituicoes = {}) {
  const limpezaFotos = {
    reclamar: vi.fn(async () => ({
      idUtilizador: 7,
      reservaToken: TOKEN,
      tentativas: 1,
    })),
    concluir: vi.fn(async () => true),
    reagendar: vi.fn(async () => true),
    ...substituicoes,
  };

  const app = criarApp({
    logger,
    chaveInterna: CHAVE,
    utilizadores: {},
    preferencias: {},
    limpezaFotos,
  });

  const pedido = () => ({
    reclamar: () =>
      request(app)
        .post('/api/v1/jobs/photo-cleanups/claim')
        .set('X-Internal-Api-Key', CHAVE),

    concluir: (id, reservaToken = TOKEN) =>
      request(app)
        .post(`/api/v1/jobs/photo-cleanups/${id}/complete`)
        .set('X-Internal-Api-Key', CHAVE)
        .send({ reservaToken }),

    reagendar: (id, reservaToken = TOKEN) =>
      request(app)
        .post(`/api/v1/jobs/photo-cleanups/${id}/retry`)
        .set('X-Internal-Api-Key', CHAVE)
        .send({ reservaToken }),
  });

  return { app, limpezaFotos, ...pedido() };
}

describe('SCRUM-49: rotas internas de limpeza de fotografias', () => {
  it('reclama uma tarefa e devolve HTTP 200', async () => {
    const { reclamar, limpezaFotos } = montar();

    const resposta = await reclamar();

    expect(resposta.status).toBe(200);
    expect(resposta.body).toEqual({
      idUtilizador: 7,
      reservaToken: TOKEN,
      tentativas: 1,
    });

    expect(limpezaFotos.reclamar).toHaveBeenCalledOnce();
  });

  it('devolve HTTP 204 quando não existem tarefas disponíveis', async () => {
    const { reclamar } = montar({
      reclamar: vi.fn(async () => null),
    });

    const resposta = await reclamar();

    expect(resposta.status).toBe(204);
    expect(resposta.text).toBe('');
  });

  it('rejeita pedidos sem chave interna', async () => {
    const { app, limpezaFotos } = montar();

    const resposta = await request(app)
      .post('/api/v1/jobs/photo-cleanups/claim');

    expect(resposta.status).toBe(401);
    expect(limpezaFotos.reclamar).not.toHaveBeenCalled();
  });

  it('conclui uma tarefa com reserva válida', async () => {
    const { concluir, limpezaFotos } = montar();

    const resposta = await concluir(7);

    expect(resposta.status).toBe(204);
    expect(limpezaFotos.concluir).toHaveBeenCalledWith(
      7,
      TOKEN,
    );
  });

  it('devolve HTTP 409 quando a reserva já não é válida', async () => {
    const { concluir } = montar({
      concluir: vi.fn(async () => false),
    });

    const resposta = await concluir(7);

    expect(resposta.status).toBe(409);
    expect(resposta.body.codigo).toBe('RESERVA_INVALIDA');
  });

  it('rejeita um token inválido na conclusão', async () => {
    const { concluir, limpezaFotos } = montar();

    const resposta = await concluir(7, 'token-invalido');

    expect(resposta.status).toBe(422);
    expect(limpezaFotos.concluir).not.toHaveBeenCalled();
  });

  it('rejeita um identificador de utilizador inválido', async () => {
    const { concluir, limpezaFotos } = montar();

    const resposta = await concluir(0);

    expect(resposta.status).toBe(422);
    expect(limpezaFotos.concluir).not.toHaveBeenCalled();
  });

  it('reagenda uma tarefa após falha', async () => {
    const { reagendar, limpezaFotos } = montar();

    const resposta = await reagendar(7);

    expect(resposta.status).toBe(204);
    expect(limpezaFotos.reagendar).toHaveBeenCalledWith(
      7,
      TOKEN,
    );
  });

  it('não reagenda uma tarefa com reserva inválida', async () => {
    const { reagendar } = montar({
      reagendar: vi.fn(async () => false),
    });

    const resposta = await reagendar(7);

    expect(resposta.status).toBe(409);
    expect(resposta.body.codigo).toBe('RESERVA_INVALIDA');
  });

  it('rejeita um token inválido no reagendamento', async () => {
    const { reagendar, limpezaFotos } = montar();

    const resposta = await reagendar(7, 'invalido');

    expect(resposta.status).toBe(422);
    expect(limpezaFotos.reagendar).not.toHaveBeenCalled();
  });
});

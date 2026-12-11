
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { criarLogger } from '@garms/common';
import { criarApp } from '../src/app.js';

const CHAVE = 'chave-de-teste';

const logger = criarLogger({
  servico: 'account-papi',
  nivel: 'silent',
});

const tarefa = (id) => ({
  idUtilizador: id,
  reservaToken: `token-${id}`,
  tentativas: 1,
});

function montar({
                  tarefas = [],
                  wardrobeSapi = undefined,
                  substituirUserSapi = {},
                } = {}) {
  const fila = [...tarefas];

  const userSapi = {
    reclamarLimpezaFotos: vi.fn(async () => fila.shift() ?? null),
    concluirLimpezaFotos: vi.fn(async () => {}),
    reagendarLimpezaFotos: vi.fn(async () => {}),
    ...substituirUserSapi,
  };

  const wardrobe = wardrobeSapi === undefined
    ? { apagarFotosDoUtilizador: vi.fn(async () => {}) }
    : wardrobeSapi;

  const app = criarApp({
    logger,
    chaveInterna: CHAVE,
    userSapi,
    wardrobeSapi: wardrobe,
    eventos: {
      publicarSemFalhar: vi.fn(async () => null),
    },
  });

  const executar = () =>
    request(app)
      .post('/api/v1/jobs/photo-cleanups/run')
      .set('X-Internal-Api-Key', CHAVE);

  return { app, userSapi, wardrobe, executar };
}

describe('SCRUM-49: POST /jobs/photo-cleanups/run', () => {
  it('responde 200 quando não existem tarefas pendentes', async () => {
    const { executar, userSapi } = montar();

    const resposta = await executar();

    expect(resposta.status).toBe(200);
    expect(resposta.body).toEqual({
      reclamadas: 0,
      concluidas: 0,
      reagendadas: 0,
    });

    expect(userSapi.reclamarLimpezaFotos).toHaveBeenCalledOnce();
  });

  it('processa uma tarefa e devolve o resumo correto', async () => {
    const { executar, userSapi, wardrobe } = montar({
      tarefas: [tarefa(7)],
    });

    const resposta = await executar();

    expect(resposta.status).toBe(200);
    expect(resposta.body).toEqual({
      reclamadas: 1,
      concluidas: 1,
      reagendadas: 0,
    });

    expect(wardrobe.apagarFotosDoUtilizador).toHaveBeenCalledWith(7);
    expect(userSapi.concluirLimpezaFotos).toHaveBeenCalledWith(
      7,
      'token-7',
    );
    expect(userSapi.reagendarLimpezaFotos).not.toHaveBeenCalled();
  });

  it('rejeita pedidos sem chave interna', async () => {
    const { app, userSapi } = montar({
      tarefas: [tarefa(7)],
    });

    const resposta = await request(app)
      .post('/api/v1/jobs/photo-cleanups/run');

    expect(resposta.status).toBe(401);
    expect(userSapi.reclamarLimpezaFotos).not.toHaveBeenCalled();
  });

  it('rejeita uma chave interna incorreta', async () => {
    const { app, userSapi } = montar();

    const resposta = await request(app)
      .post('/api/v1/jobs/photo-cleanups/run')
      .set('X-Internal-Api-Key', 'chave-errada');

    expect(resposta.status).toBe(401);
    expect(userSapi.reclamarLimpezaFotos).not.toHaveBeenCalled();
  });

  it('responde 503 quando a Wardrobe SAPI não está configurada', async () => {
    const { executar, userSapi } = montar({
      wardrobeSapi: null,
      tarefas: [tarefa(7)],
    });

    const resposta = await executar();

    expect(resposta.status).toBe(503);
    expect(userSapi.reclamarLimpezaFotos).not.toHaveBeenCalled();
  });

  it('reagenda a tarefa quando a eliminação no Storage falha', async () => {
    const wardrobeSapi = {
      apagarFotosDoUtilizador: vi.fn(async () => {
        throw new Error('Supabase indisponível');
      }),
    };

    const { executar, userSapi } = montar({
      tarefas: [tarefa(7)],
      wardrobeSapi,
    });

    const resposta = await executar();

    expect(resposta.status).toBe(200);
    expect(resposta.body).toEqual({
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

  it('limita a execução a dez tarefas', async () => {
    const tarefas = Array.from(
      { length: 12 },
      (_, indice) => tarefa(indice + 1),
    );

    const { executar, userSapi, wardrobe } = montar({ tarefas });

    const resposta = await executar();

    expect(resposta.status).toBe(200);
    expect(resposta.body).toEqual({
      reclamadas: 10,
      concluidas: 10,
      reagendadas: 0,
    });

    expect(userSapi.reclamarLimpezaFotos).toHaveBeenCalledTimes(10);
    expect(wardrobe.apagarFotosDoUtilizador).toHaveBeenCalledTimes(10);
    expect(userSapi.concluirLimpezaFotos).toHaveBeenCalledTimes(10);
  });

  it('não declara sucesso se a confirmação no MySQL falhar', async () => {
    const { executar, userSapi } = montar({
      tarefas: [tarefa(7)],
      substituirUserSapi: {
        concluirLimpezaFotos: vi.fn(async () => {
          throw new Error('Falha ao confirmar no MySQL');
        }),
      },
    });

    const resposta = await executar();

    expect(resposta.status).toBeGreaterThanOrEqual(500);
    expect(userSapi.concluirLimpezaFotos).toHaveBeenCalledWith(
      7,
      'token-7',
    );
    expect(userSapi.reagendarLimpezaFotos).not.toHaveBeenCalled();
  });
});

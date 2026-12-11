
import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { criarLogger, ErroApi } from '@garms/common';
import { criarApp } from '../src/app.js';

const CHAVE_INTERNA = 'chave-interna-de-testes';
const AUTH_SUB = 'auth0|utilizador-teste';

function montar() {
  const eliminacoesConta = {
    registar: vi.fn().mockResolvedValue({
      idUtilizador: 7,
    }),
    reclamar: vi.fn().mockResolvedValue(null),
    concluir: vi.fn().mockResolvedValue(true),
    reagendar: vi.fn().mockResolvedValue(true),
  };

  const app = criarApp({
    logger: criarLogger({
      servico: 'user-sapi-test',
      nivel: 'silent',
    }),
    chaveInterna: CHAVE_INTERNA,
    utilizadores: {},
    preferencias: {},
    eliminacoesConta,
  });

  return { app, eliminacoesConta };
}

describe('SCRUM-49: rotas internas de eliminacao de contas', () => {
  it('rejeita pedidos sem chave interna', async () => {
    const { app, eliminacoesConta } = montar();

    const resposta = await request(app)
      .post('/api/v1/jobs/account-deletions/7/register')
      .send({ authSub: AUTH_SUB });

    expect(resposta.status).toBe(401);
    expect(eliminacoesConta.registar).not.toHaveBeenCalled();
  });

  it('rejeita pedidos com chave interna incorreta', async () => {
    const { app, eliminacoesConta } = montar();

    const resposta = await request(app)
      .post('/api/v1/jobs/account-deletions/7/register')
      .set('X-Internal-Api-Key', 'chave-incorreta')
      .send({ authSub: AUTH_SUB });

    expect(resposta.status).toBe(401);
    expect(eliminacoesConta.registar).not.toHaveBeenCalled();
  });

  it('regista a intencao com chave e dados validos', async () => {
    const { app, eliminacoesConta } = montar();

    const resposta = await request(app)
      .post('/api/v1/jobs/account-deletions/7/register')
      .set('X-Internal-Api-Key', CHAVE_INTERNA)
      .send({ authSub: AUTH_SUB });

    expect(resposta.status).toBe(200);
    expect(resposta.body).toEqual({ idUtilizador: 7 });

    expect(eliminacoesConta.registar).toHaveBeenCalledOnce();
    expect(eliminacoesConta.registar).toHaveBeenCalledWith(
      7,
      AUTH_SUB,
    );
  });

  it('rejeita um identificador de utilizador invalido', async () => {
    const { app, eliminacoesConta } = montar();

    const resposta = await request(app)
      .post('/api/v1/jobs/account-deletions/7.5/register')
      .set('X-Internal-Api-Key', CHAVE_INTERNA)
      .send({ authSub: AUTH_SUB });

    expect(resposta.status).toBe(422);
    expect(eliminacoesConta.registar).not.toHaveBeenCalled();
  });

  it('rejeita pedidos sem authSub valido', async () => {
    const { app, eliminacoesConta } = montar();

    const resposta = await request(app)
      .post('/api/v1/jobs/account-deletions/7/register')
      .set('X-Internal-Api-Key', CHAVE_INTERNA)
      .send({ authSub: '   ' });

    expect(resposta.status).toBe(422);
    expect(eliminacoesConta.registar).not.toHaveBeenCalled();
  });

  it('devolve 409 quando existe conflito de identidade', async () => {
    const { app, eliminacoesConta } = montar();

    eliminacoesConta.registar.mockRejectedValueOnce(
      new ErroApi(
        409,
        'ELIMINACAO_CONFLITANTE',
        'Existe uma eliminacao pendente para outra identidade.',
      ),
    );

    const resposta = await request(app)
      .post('/api/v1/jobs/account-deletions/7/register')
      .set('X-Internal-Api-Key', CHAVE_INTERNA)
      .send({ authSub: AUTH_SUB });

    expect(resposta.status).toBe(409);
  });
});

const TOKEN = '123e4567-e89b-42d3-a456-426614174000';

describe('SCRUM-49: processamento interno de eliminacoes', () => {
  it('reclama uma tarefa disponivel', async () => {
    const { app, eliminacoesConta } = montar();

    const tarefa = {
      idUtilizador: 7,
      authSub: AUTH_SUB,
      reservaToken: TOKEN,
      tentativas: 1,
    };

    eliminacoesConta.reclamar.mockResolvedValueOnce(tarefa);

    const resposta = await request(app)
      .post('/api/v1/jobs/account-deletions/claim')
      .set('X-Internal-Api-Key', CHAVE_INTERNA);

    expect(resposta.status).toBe(200);
    expect(resposta.body).toEqual(tarefa);
    expect(eliminacoesConta.reclamar).toHaveBeenCalledOnce();
  });

  it('devolve 204 quando nao existem tarefas disponiveis', async () => {
    const { app, eliminacoesConta } = montar();

    const resposta = await request(app)
      .post('/api/v1/jobs/account-deletions/claim')
      .set('X-Internal-Api-Key', CHAVE_INTERNA);

    expect(resposta.status).toBe(204);
    expect(eliminacoesConta.reclamar).toHaveBeenCalledOnce();
  });

  it('protege a reclamacao com chave interna', async () => {
    const { app, eliminacoesConta } = montar();

    const resposta = await request(app)
      .post('/api/v1/jobs/account-deletions/claim');

    expect(resposta.status).toBe(401);
    expect(eliminacoesConta.reclamar).not.toHaveBeenCalled();
  });

  it('conclui uma eliminacao com reserva valida', async () => {
    const { app, eliminacoesConta } = montar();

    const resposta = await request(app)
      .post('/api/v1/jobs/account-deletions/7/complete')
      .set('X-Internal-Api-Key', CHAVE_INTERNA)
      .send({ reservaToken: TOKEN });

    expect(resposta.status).toBe(204);
    expect(eliminacoesConta.concluir).toHaveBeenCalledWith(
      7,
      TOKEN,
    );
  });

  it('devolve 409 quando a conclusao e rejeitada', async () => {
    const { app, eliminacoesConta } = montar();

    eliminacoesConta.concluir.mockResolvedValueOnce(false);

    const resposta = await request(app)
      .post('/api/v1/jobs/account-deletions/7/complete')
      .set('X-Internal-Api-Key', CHAVE_INTERNA)
      .send({ reservaToken: TOKEN });

    expect(resposta.status).toBe(409);
  });

  it('rejeita token invalido na conclusao', async () => {
    const { app, eliminacoesConta } = montar();

    const resposta = await request(app)
      .post('/api/v1/jobs/account-deletions/7/complete')
      .set('X-Internal-Api-Key', CHAVE_INTERNA)
      .send({ reservaToken: 'invalido' });

    expect(resposta.status).toBe(422);
    expect(eliminacoesConta.concluir).not.toHaveBeenCalled();
  });

  it('rejeita id invalido na conclusao', async () => {
    const { app, eliminacoesConta } = montar();

    const resposta = await request(app)
      .post('/api/v1/jobs/account-deletions/0/complete')
      .set('X-Internal-Api-Key', CHAVE_INTERNA)
      .send({ reservaToken: TOKEN });

    expect(resposta.status).toBe(422);
    expect(eliminacoesConta.concluir).not.toHaveBeenCalled();
  });

  it('reagenda uma eliminacao com reserva valida', async () => {
    const { app, eliminacoesConta } = montar();

    const resposta = await request(app)
      .post('/api/v1/jobs/account-deletions/7/retry')
      .set('X-Internal-Api-Key', CHAVE_INTERNA)
      .send({ reservaToken: TOKEN });

    expect(resposta.status).toBe(204);
    expect(eliminacoesConta.reagendar).toHaveBeenCalledWith(
      7,
      TOKEN,
    );
  });

  it('devolve 409 quando o reagendamento e rejeitado', async () => {
    const { app, eliminacoesConta } = montar();

    eliminacoesConta.reagendar.mockResolvedValueOnce(false);

    const resposta = await request(app)
      .post('/api/v1/jobs/account-deletions/7/retry')
      .set('X-Internal-Api-Key', CHAVE_INTERNA)
      .send({ reservaToken: TOKEN });

    expect(resposta.status).toBe(409);
  });

  it('rejeita token invalido no reagendamento', async () => {
    const { app, eliminacoesConta } = montar();

    const resposta = await request(app)
      .post('/api/v1/jobs/account-deletions/7/retry')
      .set('X-Internal-Api-Key', CHAVE_INTERNA)
      .send({ reservaToken: 'invalido' });

    expect(resposta.status).toBe(422);
    expect(eliminacoesConta.reagendar).not.toHaveBeenCalled();
  });

  it('protege conclusao e reagendamento com chave interna', async () => {
    const { app, eliminacoesConta } = montar();

    for (const operacao of ['complete', 'retry']) {
      const resposta = await request(app)
        .post(`/api/v1/jobs/account-deletions/7/${operacao}`)
        .send({ reservaToken: TOKEN });

      expect(resposta.status).toBe(401);
    }

    expect(eliminacoesConta.concluir).not.toHaveBeenCalled();
    expect(eliminacoesConta.reagendar).not.toHaveBeenCalled();
  });
});

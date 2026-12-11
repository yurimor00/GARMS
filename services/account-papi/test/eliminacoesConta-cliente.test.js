import { describe, expect, it, vi } from 'vitest';
import { criarClienteUserSapi } from '../src/userSapi.js';

const BASE = 'http://user-sapi:3001/api/v1';
const TOKEN = '123e4567-e89b-42d3-a456-426614174000';
const AUTH_SUB = 'auth0|utilizador-teste';

function montar(estado, corpo) {
  const pedidos = [];

  const fetch = vi.fn(async (url, opcoes) => {
    pedidos.push({
      url,
      metodo: opcoes.method,
      corpo: opcoes.body,
      chaveInterna: new Headers(opcoes.headers).get('X-Internal-Api-Key'),
    });

    return new Response(
      corpo === undefined ? null : JSON.stringify(corpo),
      { status: estado },
    );
  });

  const cliente = criarClienteUserSapi({
    url: BASE,
    chaveInterna: 'chave-de-teste',
    fetch,
  });

  return { cliente, pedidos, fetch };
}

describe('SCRUM-49: cliente de eliminacoes pendentes da User SAPI', () => {
  it('regista a intencao antes de eliminar a identidade no Auth0', async () => {
    const { cliente, pedidos } = montar(200, { idUtilizador: 7 });

    await expect(
      cliente.registarEliminacaoConta(7, AUTH_SUB),
    ).resolves.toEqual({ idUtilizador: 7 });

    expect(pedidos).toHaveLength(1);
    expect(pedidos[0].metodo).toBe('POST');
    expect(pedidos[0].url).toBe(`${BASE}/jobs/account-deletions/7/register`);
    expect(pedidos[0].chaveInterna).toBe('chave-de-teste');
    expect(JSON.parse(pedidos[0].corpo)).toEqual({ authSub: AUTH_SUB });
  });

  it('rejeita registo com identificador inesperado na resposta', async () => {
    const { cliente } = montar(200, { idUtilizador: 8 });

    await expect(
      cliente.registarEliminacaoConta(7, AUTH_SUB),
    ).rejects.toMatchObject({ estado: 503 });
  });

  it('nao considera um conflito no registo como sucesso', async () => {
    const { cliente } = montar(409, {
      codigo: 'ELIMINACAO_CONFLITANTE',
      mensagem: 'Identidade divergente',
    });

    await expect(
      cliente.registarEliminacaoConta(7, AUTH_SUB),
    ).rejects.toMatchObject({ estado: 503 });
  });

  it('reclama uma eliminacao valida e valida todos os campos', async () => {
    const tarefa = {
      idUtilizador: 7,
      authSub: AUTH_SUB,
      reservaToken: TOKEN,
      tentativas: 2,
    };
    const { cliente, pedidos } = montar(200, tarefa);

    await expect(cliente.reclamarEliminacaoConta()).resolves.toEqual(tarefa);

    expect(pedidos[0].metodo).toBe('POST');
    expect(pedidos[0].url).toBe(`${BASE}/jobs/account-deletions/claim`);
    expect(pedidos[0].chaveInterna).toBe('chave-de-teste');
  });

  it('devolve null quando nao existem eliminacoes disponiveis', async () => {
    const { cliente } = montar(204);

    await expect(cliente.reclamarEliminacaoConta()).resolves.toBeNull();
  });

  it('rejeita uma tarefa sem authSub valido', async () => {
    const { cliente } = montar(200, {
      idUtilizador: 7,
      authSub: '   ',
      reservaToken: TOKEN,
      tentativas: 1,
    });

    await expect(
      cliente.reclamarEliminacaoConta(),
    ).rejects.toMatchObject({ estado: 503 });
  });

  it('rejeita uma tarefa com reservaToken invalido', async () => {
    const { cliente } = montar(200, {
      idUtilizador: 7,
      authSub: AUTH_SUB,
      reservaToken: 'invalido',
      tentativas: 1,
    });

    await expect(
      cliente.reclamarEliminacaoConta(),
    ).rejects.toMatchObject({ estado: 503 });
  });

  it('propaga erros HTTP da reclamacao', async () => {
    const { cliente } = montar(500, {
      codigo: 'ERRO_INTERNO',
      mensagem: 'MySQL indisponivel',
    });

    await expect(
      cliente.reclamarEliminacaoConta(),
    ).rejects.toMatchObject({ estado: 503 });
  });

  it('conclui uma eliminacao apenas com HTTP 204', async () => {
    const { cliente, pedidos } = montar(204);

    await expect(
      cliente.concluirEliminacaoConta(7, TOKEN),
    ).resolves.toBeUndefined();

    expect(pedidos[0].metodo).toBe('POST');
    expect(pedidos[0].url).toBe(`${BASE}/jobs/account-deletions/7/complete`);
    expect(JSON.parse(pedidos[0].corpo)).toEqual({ reservaToken: TOKEN });
  });

  it('rejeita uma conclusao recusada pela User SAPI', async () => {
    const { cliente } = montar(409, {
      codigo: 'RESERVA_INVALIDA',
      mensagem: 'Reserva expirada',
    });

    await expect(
      cliente.concluirEliminacaoConta(7, TOKEN),
    ).rejects.toMatchObject({ estado: 503 });
  });

  it('reagenda uma eliminacao apenas com HTTP 204', async () => {
    const { cliente, pedidos } = montar(204);

    await expect(
      cliente.reagendarEliminacaoConta(7, TOKEN),
    ).resolves.toBeUndefined();

    expect(pedidos[0].metodo).toBe('POST');
    expect(pedidos[0].url).toBe(`${BASE}/jobs/account-deletions/7/retry`);
    expect(JSON.parse(pedidos[0].corpo)).toEqual({ reservaToken: TOKEN });
  });

  it('rejeita um reagendamento recusado pela User SAPI', async () => {
    const { cliente } = montar(409, {
      codigo: 'RESERVA_INVALIDA',
      mensagem: 'Reserva expirada',
    });

    await expect(
      cliente.reagendarEliminacaoConta(7, TOKEN),
    ).rejects.toMatchObject({ estado: 503 });
  });

  it('nao considera uma falha de rede como sucesso', async () => {
    const cliente = criarClienteUserSapi({
      url: BASE,
      chaveInterna: 'chave-de-teste',
      fetch: vi.fn(async () => {
        throw new Error('Ligacao indisponivel');
      }),
    });

    await expect(
      cliente.reclamarEliminacaoConta(),
    ).rejects.toMatchObject({ estado: 503 });
  });
});

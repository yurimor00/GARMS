
import { describe, expect, it, vi } from 'vitest';
import { criarClienteUserSapi } from '../src/userSapi.js';

const BASE = 'http://user-sapi:3001/api/v1';
const TOKEN = '123e4567-e89b-42d3-a456-426614174000';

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

describe('SCRUM-49: cliente de tarefas pendentes da User SAPI', () => {
  it('reclama uma tarefa válida com HTTP 200', async () => {
    const tarefa = {
      idUtilizador: 7,
      reservaToken: TOKEN,
      tentativas: 1,
    };

    const { cliente, pedidos } = montar(200, tarefa);

    expect(await cliente.reclamarLimpezaFotos()).toEqual(tarefa);

    expect(pedidos[0].metodo).toBe('POST');
    expect(pedidos[0].url).toBe(
      `${BASE}/jobs/photo-cleanups/claim`,
    );
    expect(pedidos[0].chaveInterna).toBe('chave-de-teste');
  });

  it('devolve null quando não há tarefas disponíveis', async () => {
    const { cliente } = montar(204);

    await expect(
      cliente.reclamarLimpezaFotos(),
    ).resolves.toBeNull();
  });

  it('rejeita uma tarefa com dados inválidos', async () => {
    const { cliente } = montar(200, {
      idUtilizador: 7,
      reservaToken: 'token-invalido',
      tentativas: 1,
    });

    await expect(
      cliente.reclamarLimpezaFotos(),
    ).rejects.toMatchObject({ estado: 503 });
  });

  it('propaga erros HTTP da reclamação', async () => {
    const { cliente } = montar(500, {
      codigo: 'ERRO_INTERNO',
      mensagem: 'Falha no MySQL',
    });

    await expect(
      cliente.reclamarLimpezaFotos(),
    ).rejects.toMatchObject({ estado: 503 });
  });

  it('confirma uma limpeza com HTTP 204', async () => {
    const { cliente, pedidos } = montar(204);

    await expect(
      cliente.concluirLimpezaFotos(7, TOKEN),
    ).resolves.toBeUndefined();

    expect(pedidos[0].metodo).toBe('POST');
    expect(pedidos[0].url).toBe(
      `${BASE}/jobs/photo-cleanups/7/complete`,
    );
    expect(JSON.parse(pedidos[0].corpo)).toEqual({
      reservaToken: TOKEN,
    });
  });

  it('não aceita uma conclusão com reserva rejeitada', async () => {
    const { cliente } = montar(409, {
      codigo: 'RESERVA_INVALIDA',
      mensagem: 'Reserva inválida',
    });

    await expect(
      cliente.concluirLimpezaFotos(7, TOKEN),
    ).rejects.toMatchObject({ estado: 503 });
  });

  it('reagenda uma limpeza com HTTP 204', async () => {
    const { cliente, pedidos } = montar(204);

    await expect(
      cliente.reagendarLimpezaFotos(7, TOKEN),
    ).resolves.toBeUndefined();

    expect(pedidos[0].metodo).toBe('POST');
    expect(pedidos[0].url).toBe(
      `${BASE}/jobs/photo-cleanups/7/retry`,
    );
    expect(JSON.parse(pedidos[0].corpo)).toEqual({
      reservaToken: TOKEN,
    });
  });

  it('não aceita um reagendamento com reserva rejeitada', async () => {
    const { cliente } = montar(409, {
      codigo: 'RESERVA_INVALIDA',
      mensagem: 'Reserva inválida',
    });

    await expect(
      cliente.reagendarLimpezaFotos(7, TOKEN),
    ).rejects.toMatchObject({ estado: 503 });
  });

  it('não considera uma falha de rede como sucesso', async () => {
    const cliente = criarClienteUserSapi({
      url: BASE,
      chaveInterna: 'chave-de-teste',
      fetch: vi.fn(async () => {
        throw new Error('Ligação indisponível');
      }),
    });

    await expect(
      cliente.reclamarLimpezaFotos(),
    ).rejects.toMatchObject({ estado: 503 });
  });
});

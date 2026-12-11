// SCRUM-49: sessoes WebSocket ja abertas, RabbitMQ e revalidacao de contas.
import { createServer } from 'node:http';
import { io as ligarCliente } from 'socket.io-client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { criarLogger, naoAutenticado, servicoIndisponivel } from '@garms/common';
import {
  CAMINHO_WS, EVENTO_ALERTA, EVENTO_CONTA_ELIMINADA, criarTempoReal,
} from '../src/tempoReal.js';

const logger = criarLogger({ servico: 'eapi', nivel: 'silent' });
let ativo;

async function montar({ revalidarConta = null, intervaloVerificacaoContaMs = 20 } = {}) {
  const servidorHttp = createServer();
  const accountPapi = {
    obterPreferencias: vi.fn(async () => null),
  };
  const weatherSapi = { alertasAtivos: vi.fn(async () => []) };
  const ids = { 'auth0|ana': 1, 'auth0|rui': 2 };
  const tempoReal = criarTempoReal({
    servidorHttp,
    // Estes testes abrangem autorizacao de sessoes ja ligadas, nao a assinatura JWT.
    verificarToken: async (token) => ({ sub: token }),
    resolverId: async (payload) => ids[payload.sub],
    accountPapi,
    weatherSapi,
    logger,
    revalidarConta,
    intervaloVerificacaoContaMs,
  });
  await new Promise((resolve) => servidorHttp.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${servidorHttp.address().port}`;
  ativo = { tempoReal, clientes: [] };

  function ligar(sub) {
    const cliente = ligarCliente(url, {
      path: CAMINHO_WS,
      transports: ['websocket'],
      auth: { token: sub },
      reconnection: false,
    });
    ativo.clientes.push(cliente);
    return new Promise((resolve, reject) => {
      cliente.once('connect', () => resolve(cliente));
      cliente.once('connect_error', reject);
    });
  }

  return { tempoReal, ligar, accountPapi };
}

afterEach(async () => {
  for (const cliente of ativo?.clientes ?? []) cliente.disconnect();
  await ativo?.tempoReal.fechar();
  ativo = undefined;
});

describe('SCRUM-49: WebSockets de contas eliminadas', () => {
  it('user.deleted fecha todos os separadores de uma conta sem afetar outras', async () => {
    const { tempoReal, ligar } = await montar();
    const ana1 = await ligar('auth0|ana');
    const ana2 = await ligar('auth0|ana');
    const rui = await ligar('auth0|rui');

    await expect(tempoReal.tratarEvento({ type: EVENTO_CONTA_ELIMINADA, idUtilizador: 1 })).resolves.toBe(2);
    await vi.waitFor(() => {
      expect(ana1.connected).toBe(false);
      expect(ana2.connected).toBe(false);
    });
    expect(rui.connected).toBe(true);
  });

  it('um segundo user.deleted nao volta a desligar ligacoes', async () => {
    const { tempoReal, ligar } = await montar();
    const ana = await ligar('auth0|ana');
    expect(await tempoReal.tratarEliminacao({ idUtilizador: 1 })).toBe(1);
    await vi.waitFor(() => expect(ana.connected).toBe(false));
    expect(await tempoReal.tratarEliminacao({ idUtilizador: 1 })).toBe(0);
  });

  it('id invalido ou evento desconhecido nao terminam as ligacoes', async () => {
    const { tempoReal, ligar } = await montar();
    const rui = await ligar('auth0|rui');
    for (const id of [null, 0, -1, 1.2, '2']) {
      expect(await tempoReal.tratarEliminacao({ idUtilizador: id })).toBe(0);
    }
    expect(await tempoReal.tratarEvento({ type: 'evento.inexistente', idUtilizador: 2 })).toBe(0);
    expect(rui.connected).toBe(true);
  });

  it('weather.alert continua a ser processado pelo mesmo despachante', async () => {
    const { tempoReal, ligar, accountPapi } = await montar();
    const ana = await ligar('auth0|ana');
    accountPapi.obterPreferencias.mockResolvedValue({ notificacoesAtivas: true, latitude: 37.74, longitude: -25.67 });
    const recebido = [];
    ana.on(EVENTO_ALERTA, (dados) => recebido.push(dados));
    await expect(tempoReal.tratarEvento({
      type: 'weather.alert', data: {
        alertId: 'w1', locationKey: '37.74,-25.67', fase: 'START', titulo: 'Chuva',
      },
    })).resolves.toBe(1);
    await vi.waitFor(() => expect(recebido).toHaveLength(1));
  });

  it('revalidacao periodica permite uma conta que continua ativa', async () => {
    const revalidarConta = vi.fn(async ({ idUtilizador }) => idUtilizador);
    const { ligar } = await montar({ revalidarConta });
    const ana = await ligar('auth0|ana');
    await vi.waitFor(() => expect(revalidarConta.mock.calls.length).toBeGreaterThanOrEqual(2));
    expect(revalidarConta).toHaveBeenCalledWith({ idUtilizador: 1, authSub: 'auth0|ana', log: logger });
    expect(ana.connected).toBe(true);
  });

  it('revalidacao periodica desliga conta que entrou em eliminacao, mesmo sem evento', async () => {
    let pendente = false;
    const revalidarConta = vi.fn(async ({ idUtilizador }) => {
      if (pendente) throw naoAutenticado('Conta pendente.');
      return idUtilizador;
    });
    const { ligar } = await montar({ revalidarConta });
    const ana = await ligar('auth0|ana');
    await vi.waitFor(() => expect(revalidarConta).toHaveBeenCalled());
    expect(ana.connected).toBe(true);
    pendente = true;
    await vi.waitFor(() => expect(ana.connected).toBe(false), { timeout: 1000, interval: 10 });
  });

  it('verificacoes periodicas da mesma ligacao nao se sobrepoem', async () => {
    let chamadas = 0;
    let libertar;
    const bloqueio = new Promise((resolve) => { libertar = resolve; });
    const revalidarConta = vi.fn(async ({ idUtilizador }) => {
      chamadas++;
      if (chamadas === 1) await bloqueio;
      return idUtilizador;
    });
    const { ligar } = await montar({ revalidarConta, intervaloVerificacaoContaMs: 10 });
    const ana = await ligar('auth0|ana');
    await vi.waitFor(() => expect(chamadas).toBe(1));
    await new Promise((resolve) => setTimeout(resolve, 70));
    expect(chamadas).toBe(1);
    expect(ana.connected).toBe(true);
    libertar();
    await vi.waitFor(() => expect(chamadas).toBeGreaterThan(1));
  });

  it('falha a confirmar estado (503) desliga apenas a sessao afetada', async () => {
    const revalidarConta = vi.fn(async ({ idUtilizador }) => {
      if (idUtilizador === 1) throw servicoIndisponivel();
      return idUtilizador;
    });
    const { ligar } = await montar({ revalidarConta });
    const ana = await ligar('auth0|ana');
    const rui = await ligar('auth0|rui');
    await vi.waitFor(() => expect(ana.connected).toBe(false), { timeout: 1000, interval: 10 });
    expect(rui.connected).toBe(true);
  });
});

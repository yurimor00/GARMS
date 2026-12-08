// Cliente da Account PAPI: POST /accounts (ACC-01) e GET /accounts/{id} (ACC-04), contra um servidor
// local que faz de PAPI.
import express from 'express';
import { afterEach, describe, expect, it } from 'vitest';
import { comCorrelationId } from '@garms/common';
import { criarClienteAccountPapi } from '../src/accountPapi.js';

const CONTA = { authSub: 'auth0|teste1', nome: 'Teste Um', email: 'teste1@garms.pt' };
let servidor;

// Arranca uma "Account PAPI" que responde o que o teste quiser e guarda o último pedido
// timeoutMs de 2 s por omissão: o primeiro pedido arranca o fetch a frio e, com o npm test todo em paralelo, passava dos 500 ms
async function papiFalsa(responder, timeoutMs = 2000) {
  const recebido = {};
  const app = express();
  app.use(express.json());
  app.use((req, res) => {
    recebido.metodo = req.method;
    recebido.caminho = req.originalUrl;
    recebido.cabecalhos = req.headers;
    recebido.corpo = req.body;
    responder(res);
  });
  await new Promise((resolve) => {
    servidor = app.listen(0, '127.0.0.1', resolve);
  });
  const url = `http://127.0.0.1:${servidor.address().port}/api/v1`;
  return { recebido, cliente: criarClienteAccountPapi({ url, chaveInterna: 'chave-de-teste', timeoutMs }) };
}

afterEach(
  () =>
    new Promise((resolve) => {
      if (!servidor) return resolve();
      servidor.closeAllConnections(); // o teste do timeout deixa um pedido pendurado
      servidor.close(resolve);
      servidor = undefined;
    }),
);

describe('Account PAPI: resolverConta (POST /accounts)', () => {
  it.each([200, 201])('%i: devolve o idUtilizador', async (estado) => {
    const { cliente } = await papiFalsa((res) => res.status(estado).json({ idUtilizador: 7, nome: 'Teste Um' }));
    expect(await cliente.resolverConta(CONTA)).toBe(7);
  });

  it('envia a chave interna, o correlationId e os dados do token', async () => {
    const { cliente, recebido } = await papiFalsa((res) => res.status(201).json({ idUtilizador: 7 }));
    await comCorrelationId('pedido-123', () => cliente.resolverConta(CONTA));
    expect(recebido.cabecalhos['x-internal-api-key']).toBe('chave-de-teste');
    expect(recebido.cabecalhos['x-correlation-id']).toBe('pedido-123');
    expect(recebido.corpo).toEqual(CONTA);
  });

  it('409: EMAIL_JA_REGISTADO com a mensagem da PAPI', async () => {
    const { cliente } = await papiFalsa((res) =>
      res.status(409).json({ codigo: 'EMAIL_JA_REGISTADO', mensagem: 'Já existe uma conta com este email.' }),
    );
    await expect(cliente.resolverConta(CONTA)).rejects.toMatchObject({
      estado: 409,
      codigo: 'EMAIL_JA_REGISTADO',
      message: 'Já existe uma conta com este email.',
    });
  });

  it.each([
    ['401 (chave interna errada)', (res) => res.status(401).json({ codigo: 'NAO_AUTORIZADO', mensagem: 'x' })],
    ['422 (dados inválidos)', (res) => res.status(422).json({ codigo: 'VALIDACAO', mensagem: 'x' })],
    ['500', (res) => res.status(500).send('erro')],
    ['200 sem idUtilizador', (res) => res.status(200).json({ nome: 'x' })],
  ])('%s: 503 SERVICO_INDISPONIVEL, com a causa para o log', async (_, responder) => {
    const { cliente } = await papiFalsa(responder);
    await expect(cliente.resolverConta(CONTA)).rejects.toMatchObject({
      estado: 503,
      codigo: 'SERVICO_INDISPONIVEL',
      causa: expect.any(String),
    });
  });

  it('PAPI que não responde a tempo: 503', async () => {
    const { cliente } = await papiFalsa(() => {}, 500); // nunca responde
    await expect(cliente.resolverConta(CONTA)).rejects.toMatchObject({ estado: 503 });
  });

  it('o 503 traz a mensagem da conta (a que a app mostra), venha de um estado inesperado ou de falta de resposta', async () => {
    const mensagem = 'Não foi possível carregar a conta. Tente daqui a pouco.';
    const { cliente } = await papiFalsa((res) => res.status(500).json({ codigo: 'ERRO_INTERNO', mensagem: 'x' }));
    await expect(cliente.resolverConta(CONTA)).rejects.toMatchObject({ estado: 503, message: mensagem });
    const desligada = criarClienteAccountPapi({ url: 'http://127.0.0.1:9/api/v1', chaveInterna: 'x', timeoutMs: 500 });
    await expect(desligada.resolverConta(CONTA)).rejects.toMatchObject({ estado: 503, message: mensagem });
  });

  it('409 sem corpo: usa a mensagem do contrato', async () => {
    const { cliente } = await papiFalsa((res) => res.status(409).end());
    await expect(cliente.resolverConta(CONTA)).rejects.toMatchObject({
      estado: 409,
      message: 'Já existe uma conta com este email. Entre com o método que usou da primeira vez.',
    });
  });

  it('PAPI desligada: 503', async () => {
    const cliente = criarClienteAccountPapi({ url: 'http://127.0.0.1:9/api/v1', chaveInterna: 'x', timeoutMs: 500 });
    await expect(cliente.resolverConta(CONTA)).rejects.toMatchObject({ estado: 503 });
  });
});

describe('Account PAPI: obterConta (GET /accounts/{idUtilizador})', () => {
  const CONTA_PAPI = {
    idUtilizador: 7,
    nome: 'Teste Um',
    email: 'teste1@garms.pt',
    fotoPerfilUrl: null,
    dataCriado: '2026-11-29T10:00:00.000Z',
  };

  it('200: devolve a Conta tal como a PAPI a envia', async () => {
    const { cliente, recebido } = await papiFalsa((res) => res.json(CONTA_PAPI));
    expect(await cliente.obterConta(7)).toEqual(CONTA_PAPI);
    expect(recebido).toMatchObject({ metodo: 'GET', caminho: '/api/v1/accounts/7' });
    expect(recebido.cabecalhos['x-internal-api-key']).toBe('chave-de-teste');
  });

  it('404: null (a conta já não existe)', async () => {
    const { cliente } = await papiFalsa((res) => res.status(404).json({ codigo: 'NAO_ENCONTRADO', mensagem: 'x' }));
    expect(await cliente.obterConta(7)).toBeNull();
  });

  it.each([
    ['422 (bug: id inválido)', (res) => res.status(422).json({ codigo: 'VALIDACAO', mensagem: 'x' })],
    ['503 (User SAPI em baixo)', (res) => res.status(503).json({ codigo: 'SERVICO_INDISPONIVEL', mensagem: 'x' })],
    ['200 sem idUtilizador', (res) => res.json({ nome: 'x' })],
  ])('%s: 503 com a mensagem da conta', async (_, responder) => {
    const { cliente } = await papiFalsa(responder);
    await expect(cliente.obterConta(7)).rejects.toMatchObject({
      estado: 503,
      message: 'Não foi possível carregar a conta. Tente daqui a pouco.',
      causa: expect.stringContaining('GET /accounts/{idUtilizador}'),
    });
  });
});

describe('Account PAPI: obterPreferencias (GET /me/preferences)', () => {
  const PREFERENCIAS = {
    estilos: ['casual'],
    priorizarFavorito: true,
    evitarRepeticao: true,
    aprenderComUso: true,
    localizacaoAtiva: false,
    cidade: null,
    latitude: null,
    longitude: null,
    notificacoesAtivas: true,
  };

  it('200: devolve as preferências; envia o X-User-Id', async () => {
    const { cliente, recebido } = await papiFalsa((res) => res.json(PREFERENCIAS));
    expect(await cliente.obterPreferencias(7)).toEqual(PREFERENCIAS);
    expect(recebido).toMatchObject({ metodo: 'GET', caminho: '/api/v1/me/preferences' });
    expect(recebido.cabecalhos['x-user-id']).toBe('7');
  });

  it('404: null (a conta já não existe)', async () => {
    const { cliente } = await papiFalsa((res) => res.status(404).json({ codigo: 'NAO_ENCONTRADO', mensagem: 'x' }));
    expect(await cliente.obterPreferencias(7)).toBeNull();
  });

  it('503 da PAPI ou corpo sem estilos: 503', async () => {
    const { cliente } = await papiFalsa((res) => res.json({ cidade: 'x' }));
    await expect(cliente.obterPreferencias(7)).rejects.toMatchObject({ estado: 503 });
  });
});
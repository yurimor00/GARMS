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

// --- SCRUM-124: rotas /me ----------------------------------------------------------------------

const ESTILO = { estilos: ['casual'], priorizarFavorito: true, evitarRepeticao: false, aprenderComUso: true };
const PREFS = {
  ...ESTILO,
  localizacaoAtiva: false,
  cidade: 'Ponta Delgada',
  latitude: 37.74,
  longitude: -25.67,
  notificacoesAtivas: true,
  lembretesEventosAtivos: false,
};
const CONTA_PUBLICA = {
  idUtilizador: 7,
  nome: 'Sara F.',
  email: 'teste1@garms.pt',
  fotoPerfilUrl: null,
  dataCriado: '2026-11-29T10:00:00.000Z',
};
const ERRO_VALIDACAO = {
  codigo: 'VALIDACAO',
  mensagem: 'Há campos inválidos.',
  campos: [{ campo: 'nome', erro: 'obrigatório' }],
};

describe('Account PAPI: rotas /me (SCRUM-124)', () => {
  it('PER-01 alterarConta: PATCH /me com X-User-Id e só o nome; devolve a Conta', async () => {
    const { cliente, recebido } = await papiFalsa((res) => res.json(CONTA_PUBLICA));
    expect(await cliente.alterarConta(7, { nome: 'Sara F.', email: 'x@y.pt' })).toEqual(CONTA_PUBLICA);
    expect(recebido).toMatchObject({ metodo: 'PATCH', caminho: '/api/v1/me', corpo: { nome: 'Sara F.' } });
    expect(recebido.cabecalhos['x-user-id']).toBe('7');
  });

  it('PER-04 obterPreferencias: GET /me/preferences', async () => {
    const { cliente, recebido } = await papiFalsa((res) => res.json(PREFS));
    expect(await cliente.obterPreferencias(7)).toEqual(PREFS);
    expect(recebido).toMatchObject({ metodo: 'GET', caminho: '/api/v1/me/preferences' });
  });

  it('PER-05 guardarPreferencias: PUT /me/preferences só com os quatro campos', async () => {
    const { cliente, recebido } = await papiFalsa((res) => res.json(ESTILO));
    expect(await cliente.guardarPreferencias(7, { ...ESTILO, cidade: 'x' })).toEqual(ESTILO);
    expect(recebido).toMatchObject({ metodo: 'PUT', caminho: '/api/v1/me/preferences', corpo: ESTILO });
  });

  it('SCRUM-97: altera apenas os alertas meteorológicos', async () => {
    const { cliente, recebido } = await papiFalsa((res) =>
      res.json({
        notificacoesAtivas: false,
        lembretesEventosAtivos: true,
        extra: 1,
      })
    );

    expect(
      await cliente.alterarNotificacoes(7, {
        notificacoesAtivas: false,
      })
    ).toEqual({
      notificacoesAtivas: false,
      lembretesEventosAtivos: true,
    });

    expect(recebido).toMatchObject({
      metodo: 'PUT',
      caminho: '/api/v1/me/notifications',
    });

    expect(recebido.corpo).toEqual({
      notificacoesAtivas: false,
    });
  });

  it('SCRUM-97: altera apenas os lembretes de eventos', async () => {
    const { cliente, recebido } = await papiFalsa((res) =>
      res.json({
        notificacoesAtivas: true,
        lembretesEventosAtivos: false,
        extra: 1,
      })
    );

    expect(
      await cliente.alterarNotificacoes(7, {
        lembretesEventosAtivos: false,
      })
    ).toEqual({
      notificacoesAtivas: true,
      lembretesEventosAtivos: false,
    });

    expect(recebido).toMatchObject({
      metodo: 'PUT',
      caminho: '/api/v1/me/notifications',
    });

    expect(recebido.corpo).toEqual({
      lembretesEventosAtivos: false,
    });
  });


  it('SUG-05 guardarLocalizacao: PUT /me/location só com os quatro campos; devolve a Localizacao', async () => {
    const LOCAL = { localizacaoAtiva: false, cidade: 'Ponta Delgada', latitude: 37.74, longitude: -25.67 };
    const { cliente, recebido } = await papiFalsa((res) => res.json(LOCAL));
    expect(await cliente.guardarLocalizacao(7, { ...LOCAL, notificacoesAtivas: true })).toEqual(LOCAL);
    expect(recebido).toMatchObject({ metodo: 'PUT', caminho: '/api/v1/me/location', corpo: LOCAL });
    expect(recebido.cabecalhos['x-user-id']).toBe('7');
  });

  it('SUG-05: resposta sem localizacaoAtiva booleano dá 503', async () => {
    const { cliente } = await papiFalsa((res) => res.json({ cidade: 'Lisboa' }));
    await expect(cliente.guardarLocalizacao(7, { localizacaoAtiva: false, cidade: 'Lisboa' })).rejects.toMatchObject({
      estado: 503,
    });
  });

  it('404 (a conta já não existe): null, para a rota limpar a cache e responder 401', async () => {
    const { cliente } = await papiFalsa((res) => res.status(404).json({ codigo: 'NAO_ENCONTRADO', mensagem: 'x' }));
    expect(await cliente.obterPreferencias(7)).toBeNull();
  });

  it('422 VALIDACAO: passa para a app tal como veio, com os campos (erro de quem usa a app)', async () => {
    const { cliente } = await papiFalsa((res) => res.status(422).json(ERRO_VALIDACAO));
    await expect(cliente.alterarConta(7, {})).rejects.toMatchObject({
      estado: 422,
      codigo: 'VALIDACAO',
      campos: ERRO_VALIDACAO.campos,
    });
  });

  it('422 do X-User-Id (bug nosso) ou num GET (o contrato público não o prevê): 503, nunca 422', async () => {
    const doCabecalho = {
      codigo: 'VALIDACAO',
      mensagem: 'Há campos inválidos.',
      campos: [{ campo: 'X-User-Id', erro: 'tem de ser um inteiro maior ou igual a 1' }],
    };
    const a = await papiFalsa((res) => res.status(422).json(doCabecalho));
    await expect(a.cliente.alterarConta(7, { nome: 'X' })).rejects.toMatchObject({ estado: 503 });
    await new Promise((r) => servidor.close(r));
    servidor = undefined;
    const b = await papiFalsa((res) => res.status(422).json(ERRO_VALIDACAO));
    await expect(b.cliente.obterPreferencias(7)).rejects.toMatchObject({ estado: 503 });
  });

  it.each([
    ['503 (a User SAPI falhou)', (res) => res.status(503).json({ codigo: 'SERVICO_INDISPONIVEL', mensagem: 'x' })],
    ['401 (chave interna errada)', (res) => res.status(401).json({ codigo: 'NAO_AUTORIZADO', mensagem: 'x' })],
    ['422 sem o formato Erro', (res) => res.status(422).send('x')],
    ['200 sem a lista de estilos', (res) => res.json({ nome: 'x' })],
  ])('%s: 503 SERVICO_INDISPONIVEL', async (_, responder) => {
    const { cliente } = await papiFalsa(responder);
    await expect(cliente.obterPreferencias(7)).rejects.toMatchObject({ estado: 503, codigo: 'SERVICO_INDISPONIVEL' });
  });

  it('respostas sem os campos esperados dão 503 (PATCH /me sem idUtilizador, notificações sem booleano)', async () => {
    const a = await papiFalsa((res) => res.json({ nome: 'x' }));
    await expect(a.cliente.alterarConta(7, { nome: 'x' })).rejects.toMatchObject({ estado: 503 });
    await new Promise((r) => servidor.close(r));
    servidor = undefined;
    const b = await papiFalsa((res) => res.json({ notificacoesAtivas: 'sim' }));
    await expect(b.cliente.alterarNotificacoes(7, { notificacoesAtivas: true })).rejects.toMatchObject({ estado: 503 });
  });
});

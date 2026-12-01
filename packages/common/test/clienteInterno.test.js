// Cliente interno, contra um servidor Express local que faz de "outro serviço".
import express from 'express';
import { afterEach, describe, expect, it } from 'vitest';
import { criarClienteInterno, respostaInesperada } from '../src/clienteInterno.js';
import { comCorrelationId } from '../src/contexto.js';

let servidor;

/** Arranca um serviço falso; `responder(req, res)` decide a resposta e `recebidos` guarda os pedidos. */
async function servicoFalso(responder, opcoes = {}) {
  const recebidos = [];
  const app = express();
  app.use(express.json());
  app.use((req, res) => {
    recebidos.push({ metodo: req.method, url: req.originalUrl, cabecalhos: req.headers, corpo: req.body });
    responder(req, res);
  });
  await new Promise((resolve) => {
    servidor = app.listen(0, '127.0.0.1', resolve);
  });
  const url = `http://127.0.0.1:${servidor.address().port}/api/v1/`;
  const cliente = criarClienteInterno({ servico: 'user-sapi', url, chaveInterna: 'chave-de-teste', timeoutMs: 300, ...opcoes });
  return { cliente, recebidos };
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

describe('criarClienteInterno', () => {
  it('envia a chave interna e o correlationId do pedido em curso', async () => {
    const { cliente, recebidos } = await servicoFalso((req, res) => res.json({ ok: true }));
    await comCorrelationId('pedido-123', () => cliente.pedido('GET', '/users'));
    expect(recebidos[0].cabecalhos['x-internal-api-key']).toBe('chave-de-teste');
    expect(recebidos[0].cabecalhos['x-correlation-id']).toBe('pedido-123');
  });

  it('fora de um pedido não inventa correlationId', async () => {
    const { cliente, recebidos } = await servicoFalso((req, res) => res.json({}));
    await cliente.pedido('GET', '/users');
    expect(recebidos[0].cabecalhos['x-correlation-id']).toBeUndefined();
  });

  it('envia o X-User-Id quando o pedido é em nome de um utilizador (EAPI → PAPI)', async () => {
    const { cliente, recebidos } = await servicoFalso((req, res) => res.json({}));
    await cliente.pedido('GET', '/summary', { idUtilizador: 7 });
    await cliente.pedido('GET', '/summary');
    expect(recebidos[0].cabecalhos['x-user-id']).toBe('7');
    expect(recebidos[1].cabecalhos['x-user-id']).toBeUndefined();
  });

  it.each([0, -1, 7.5, '7', null, Number.NaN])(
    'recusa um idUtilizador inválido (%s) sem fazer o pedido',
    async (idUtilizador) => {
      const { cliente, recebidos } = await servicoFalso((req, res) => res.json({}));
      await expect(cliente.pedido('GET', '/summary', { idUtilizador })).rejects.toThrow(/idUtilizador inválido/);
      expect(recebidos).toEqual([]);
    },
  );

  it('junta a base sem barras duplicadas e codifica a consulta', async () => {
    const { cliente, recebidos } = await servicoFalso((req, res) => res.json({}));
    await cliente.pedido('GET', '/users', { consulta: { authSub: 'google-oauth2|123 &x' } });
    expect(recebidos[0].url).toBe('/api/v1/users?authSub=google-oauth2%7C123+%26x');
  });

  it('envia o corpo em JSON e devolve o estado e o corpo da resposta', async () => {
    const { cliente, recebidos } = await servicoFalso((req, res) => res.status(201).json({ idUtilizador: 7 }));
    const resposta = await cliente.pedido('POST', '/users', { corpo: { nome: 'Sara' } });
    expect(recebidos[0].cabecalhos['content-type']).toMatch(/application\/json/);
    expect(recebidos[0].corpo).toEqual({ nome: 'Sara' });
    expect(resposta).toMatchObject({ estado: 201, corpo: { idUtilizador: 7 } });
  });

  it('devolve os cabeçalhos da resposta (ex.: X-Total-Count das listas)', async () => {
    const { cliente } = await servicoFalso((req, res) => res.set('X-Total-Count', '34').json({ items: [] }));
    const resposta = await cliente.pedido('GET', '/pieces');
    expect(resposta.cabecalhos.get('x-total-count')).toBe('34');
  });

  it('não decide pelos estados do contrato: 404 e 409 voltam a quem chama', async () => {
    const { cliente } = await servicoFalso((req, res) => res.status(404).json({ codigo: 'NAO_ENCONTRADO', mensagem: 'x' }));
    const resposta = await cliente.pedido('GET', '/users/9');
    expect(resposta.estado).toBe(404);
    expect(resposta.corpo.codigo).toBe('NAO_ENCONTRADO');
  });

  it('resposta sem JSON (204, ou HTML de um proxy): corpo null', async () => {
    const { cliente } = await servicoFalso((req, res) => res.status(502).send('<html>Bad Gateway</html>'));
    expect(await cliente.pedido('GET', '/users')).toMatchObject({ estado: 502, corpo: null });
  });

  it('serviço que não responde a tempo: 503 SERVICO_INDISPONIVEL com a causa', async () => {
    const { cliente } = await servicoFalso(() => {}); // nunca responde
    await expect(cliente.pedido('GET', '/users')).rejects.toMatchObject({
      estado: 503,
      codigo: 'SERVICO_INDISPONIVEL',
      causa: expect.stringMatching(/user-sapi não respondeu a GET \/users: sem resposta em 300 ms/),
    });
  });

  it('serviço desligado (ligação recusada): 503', async () => {
    const cliente = criarClienteInterno({ servico: 'user-sapi', url: 'http://127.0.0.1:1/api/v1', chaveInterna: 'x' });
    await expect(cliente.pedido('GET', '/users')).rejects.toMatchObject({ estado: 503, causa: expect.any(String) });
  });

  it('recusa ser criado sem URL ou sem chave (falha no arranque, não no primeiro pedido)', () => {
    expect(() => criarClienteInterno({ servico: 'user-sapi', chaveInterna: 'x' })).toThrow(/URL/);
    expect(() => criarClienteInterno({ servico: 'user-sapi', url: 'http://x' })).toThrow(/INTERNAL_API_KEY/);
  });
});

describe('respostaInesperada', () => {
  it('dá 503 para fora e guarda o estado e o código na causa (para o log)', () => {
    const erro = respostaInesperada('user-sapi', 'GET /users', { estado: 401, corpo: { codigo: 'NAO_AUTORIZADO' } });
    expect(erro).toMatchObject({ estado: 503, codigo: 'SERVICO_INDISPONIVEL' });
    expect(erro.causa).toBe('user-sapi respondeu 401 (NAO_AUTORIZADO) a GET /users');
  });

  it('sem corpo: «sem código»', () => {
    expect(respostaInesperada('user-sapi', 'GET /users', { estado: 500, corpo: null }).causa).toMatch(/500 \(sem código\)/);
  });
});

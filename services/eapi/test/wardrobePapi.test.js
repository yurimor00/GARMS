// Cliente da Wardrobe PAPI: GET /summary (contadores do GET /me), com um fetch falso.
// O transporte (chave interna, correlationId, timeout) já é testado no @garms/common.
import { describe, expect, it } from 'vitest';
import { criarClienteWardrobePapi, TIMEOUT_CONTADORES_MS } from '../src/wardrobePapi.js';

function clienteCom(estado, corpo) {
  const pedidos = [];
  const fetch = async (url, opcoes) => {
    pedidos.push({ url, metodo: opcoes.method, cabecalhos: opcoes.headers });
    return new Response(corpo === undefined ? null : JSON.stringify(corpo), { status: estado });
  };
  const cliente = criarClienteWardrobePapi({ url: 'http://wardrobe-papi:3006/api/v1', chaveInterna: 'x', fetch });
  return { cliente, pedidos };
}

describe('Wardrobe PAPI: obterContadores (GET /summary)', () => {
  it('200: devolve só os três contadores e envia o X-User-Id', async () => {
    const { cliente, pedidos } = clienteCom(200, { pecas: 34, conjuntos: 9, usos: 51, extra: 'ignorado' });
    expect(await cliente.obterContadores(7)).toEqual({ pecas: 34, conjuntos: 9, usos: 51 });
    expect(pedidos[0]).toMatchObject({ metodo: 'GET', url: 'http://wardrobe-papi:3006/api/v1/summary' });
    expect(pedidos[0].cabecalhos['X-User-Id']).toBe('7');
  });

  it('zeros são contadores válidos (utilizador sem peças)', async () => {
    const { cliente } = clienteCom(200, { pecas: 0, conjuntos: 0, usos: 0 });
    expect(await cliente.obterContadores(7)).toEqual({ pecas: 0, conjuntos: 0, usos: 0 });
  });

  it.each([
    ['500', 500, { codigo: 'ERRO_INTERNO', mensagem: 'x' }],
    ['401 (chave interna errada)', 401, { codigo: 'NAO_AUTORIZADO', mensagem: 'x' }],
    ['200 sem um contador', 200, { pecas: 3, conjuntos: 1 }],
    ['200 com um contador negativo', 200, { pecas: -1, conjuntos: 0, usos: 0 }],
    ['200 com texto em vez de número', 200, { pecas: '3', conjuntos: 0, usos: 0 }],
  ])('%s: 503 com a causa para o log', async (_, estado, corpo) => {
    const { cliente } = clienteCom(estado, corpo);
    await expect(cliente.obterContadores(7)).rejects.toMatchObject({
      estado: 503,
      causa: expect.stringContaining('wardrobe-papi respondeu'),
    });
  });

  it('Wardrobe PAPI que não existe (nome não resolve): 503', async () => {
    const fetch = async () => {
      throw new TypeError('fetch failed');
    };
    const cliente = criarClienteWardrobePapi({ url: 'http://wardrobe-papi:3006/api/v1', chaveInterna: 'x', fetch });
    await expect(cliente.obterContadores(7)).rejects.toMatchObject({ estado: 503, causa: expect.any(String) });
  });

  it('tempo limite de 2 s por omissão (os contadores não podem atrasar o /me)', () => {
    expect(TIMEOUT_CONTADORES_MS).toBe(2000);
  });
});

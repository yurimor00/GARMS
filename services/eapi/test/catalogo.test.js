// WDB-02 GET /api/v1/catalog: cliente da Wardrobe SAPI, cache de 1 h e rota (SCRUM-122).
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { criarLogger, servicoIndisponivel } from '@garms/common';
import { criarApp } from '../src/app.js';
import { TTL_CATALOGO_MS, criarCacheCatalogo } from '../src/catalogo.js';
import { rotasCatalogo } from '../src/rotas/catalogo.js';
import { criarClienteWardrobeSapi } from '../src/wardrobeSapi.js';

const CATALOGO = {
  categorias: [{ idCategoria: 3, nome: 'Casacos' }],
  estacoes: ['primavera', 'verao', 'outono', 'inverno'],
  estilos: ['casual', 'minimalista'],
  etiquetasMeteo: [{ idEtiquetaMeteorologica: 2, codigo: 'chuva', nomeApresentado: 'Chuva', grupo: 'condicao' }],
};

const falhaSapi = () => {
  const erro = servicoIndisponivel();
  erro.causa = 'wardrobe-sapi não respondeu a GET /catalog: fetch failed';
  return erro;
};

describe('Wardrobe SAPI: obterCatalogo (GET /catalog)', () => {
  function clienteCom(estado, corpo) {
    const pedidos = [];
    const fetch = async (url, opcoes) => {
      pedidos.push({ url, cabecalhos: opcoes.headers });
      return new Response(JSON.stringify(corpo), { status: estado });
    };
    return { cliente: criarClienteWardrobeSapi({ url: 'http://wardrobe-sapi:3002/api/v1', chaveInterna: 'x', fetch }), pedidos };
  }

  it('200: só os quatro campos do Catalogo, sem X-User-Id (o catálogo não é de ninguém)', async () => {
    const { cliente, pedidos } = clienteCom(200, { ...CATALOGO, extra: true });
    expect(await cliente.obterCatalogo()).toEqual(CATALOGO);
    expect(pedidos[0].url).toBe('http://wardrobe-sapi:3002/api/v1/catalog');
    expect(pedidos[0].cabecalhos['X-User-Id']).toBeUndefined();
    expect(pedidos[0].cabecalhos['X-Internal-Api-Key']).toBe('x');
  });

  it.each([
    ['500', 500, { codigo: 'ERRO_INTERNO', mensagem: 'x' }],
    ['200 sem estilos', 200, { ...CATALOGO, estilos: undefined }],
  ])('%s: 503 com a causa', async (_, estado, corpo) => {
    const { cliente } = clienteCom(estado, corpo);
    await expect(cliente.obterCatalogo()).rejects.toMatchObject({ estado: 503, causa: expect.stringContaining('GET /catalog') });
  });
});

describe('cache do catálogo (1 h em memória)', () => {
  function relogio(inicio = 0) {
    let agora = inicio;
    return { agora: () => agora, avancar: (ms) => (agora += ms) };
  }

  it('TTL de 1 h', () => {
    expect(TTL_CATALOGO_MS).toBe(60 * 60 * 1000);
  });

  it('dentro da hora não volta a pedir; depois da hora pede outra vez', async () => {
    const wardrobeSapi = { obterCatalogo: vi.fn(async () => CATALOGO) };
    const r = relogio();
    const cache = criarCacheCatalogo({ wardrobeSapi, agora: r.agora });
    await cache.obter();
    r.avancar(TTL_CATALOGO_MS - 1);
    await cache.obter();
    expect(wardrobeSapi.obterCatalogo).toHaveBeenCalledTimes(1);
    r.avancar(1);
    await cache.obter();
    expect(wardrobeSapi.obterCatalogo).toHaveBeenCalledTimes(2);
  });

  it('pedidos ao mesmo tempo com a cache vazia fazem um só pedido à Wardrobe SAPI', async () => {
    const wardrobeSapi = { obterCatalogo: vi.fn(() => new Promise((r) => setTimeout(() => r(CATALOGO), 20))) };
    const cache = criarCacheCatalogo({ wardrobeSapi });
    const resultados = await Promise.all([cache.obter(), cache.obter(), cache.obter()]);
    expect(resultados).toEqual([CATALOGO, CATALOGO, CATALOGO]);
    expect(wardrobeSapi.obterCatalogo).toHaveBeenCalledTimes(1);
  });

  it('sem cópia e a Wardrobe SAPI falha: lança o 503 e não guarda a falha', async () => {
    const wardrobeSapi = { obterCatalogo: vi.fn().mockRejectedValueOnce(falhaSapi()).mockResolvedValueOnce(CATALOGO) };
    const cache = criarCacheCatalogo({ wardrobeSapi });
    await expect(cache.obter()).rejects.toMatchObject({ estado: 503 });
    expect(await cache.obter()).toEqual(CATALOGO);
  });

  it('falha síncrona da Wardrobe SAPI também não fica presa na cache', async () => {
    const wardrobeSapi = {
      obterCatalogo: vi
        .fn()
        .mockImplementationOnce(() => {
          throw falhaSapi();
        })
        .mockResolvedValueOnce(CATALOGO),
    };
    const cache = criarCacheCatalogo({ wardrobeSapi });
    await expect(cache.obter()).rejects.toMatchObject({ estado: 503 });
    expect(await cache.obter()).toEqual(CATALOGO);
  });

  it('cópia expirada e a Wardrobe SAPI falha: devolve a cópia antiga e avisa no log', async () => {
    const wardrobeSapi = { obterCatalogo: vi.fn().mockResolvedValueOnce(CATALOGO).mockRejectedValueOnce(falhaSapi()) };
    const logger = { warn: vi.fn() };
    const r = relogio();
    const cache = criarCacheCatalogo({ wardrobeSapi, agora: r.agora, logger });
    await cache.obter();
    r.avancar(TTL_CATALOGO_MS);
    expect(await cache.obter()).toEqual(CATALOGO);
    expect(logger.warn).toHaveBeenCalledWith(
      { causa: expect.stringContaining('wardrobe-sapi') },
      'GET /catalog: Wardrobe SAPI falhou; a usar a cópia antiga',
    );
  });
});

describe('GET /api/v1/catalog', () => {
  function montar(catalogo) {
    const autenticado = (req, _res, next) => {
      req.idUtilizador = 7;
      next();
    };
    return criarApp({
      logger: criarLogger({ servico: 'eapi', nivel: 'silent' }),
      autenticar: [autenticado],
      rotas: [rotasCatalogo({ catalogo })],
    });
  }

  it('200: o Catalogo', async () => {
    const res = await request(montar({ obter: async () => CATALOGO })).get('/api/v1/catalog');
    expect(res.status).toBe(200);
    expect(res.body).toEqual(CATALOGO);
  });

  it('503 se não houver catálogo nenhum', async () => {
    const res = await request(
      montar({
        obter: async () => {
          throw falhaSapi();
        },
      }),
    ).get('/api/v1/catalog');
    expect(res.status).toBe(503);
    expect(res.body.codigo).toBe('SERVICO_INDISPONIVEL');
  });
});

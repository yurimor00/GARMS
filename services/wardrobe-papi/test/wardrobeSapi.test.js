// Testes do cliente da Wardrobe SAPI (passo 3 do SCRUM-121), com um fetch falso: sem rede.
import { describe, expect, it, vi } from 'vitest';
import { comCorrelationId } from '@garms/common';
import { criarClienteWardrobeSapi } from '../src/wardrobeSapi.js';

const URL_SAPI = 'http://wardrobe-sapi:3002/api/v1';

const PECA = { idPeca: 42, nome: 'Casaco', idUtilizador: 7, foto: 'pecas/7/42.jpg', eliminadaData: null };

/** fetch falso: devolve as respostas por ordem e guarda os pedidos. */
function fetchFalso(...respostas) {
  const fila = [...respostas];
  const fn = vi.fn(async () => {
    const { estado = 200, corpo = null, cabecalhos = {} } = fila.shift();
    return new Response(corpo === null ? null : JSON.stringify(corpo), {
      status: estado,
      headers: { 'Content-Type': 'application/json', ...cabecalhos },
    });
  });
  return fn;
}

function montar(...respostas) {
  const fetch = fetchFalso(...respostas);
  const sapi = criarClienteWardrobeSapi({ url: URL_SAPI, chaveInterna: 'chave', fetch });
  /** URL e opções do pedido n */
  const pedido = (n = 0) => {
    const [url, opcoes] = fetch.mock.calls[n];
    return { url: new URL(url), opcoes, corpo: opcoes.body ? JSON.parse(opcoes.body) : undefined };
  };
  return { sapi, fetch, pedido };
}

const servicoIndisponivel = { estado: 503, codigo: 'SERVICO_INDISPONIVEL' };

describe('cliente da Wardrobe SAPI: contadores (GET /stats)', () => {
  const STATS = { pecas: 34, conjuntos: 9, usos: 51, favoritos: { pecas: 6, conjuntos: 2 } };

  it('pede com o idUtilizador, a chave interna e o correlationId, e devolve só os campos do contrato', async () => {
    const { sapi, pedido } = montar({ corpo: { ...STATS, extra: 1 } });
    expect(await comCorrelationId('pedido-1', () => sapi.contadores(7))).toEqual(STATS);
    const { url, opcoes } = pedido();
    expect(url.pathname).toBe('/api/v1/stats');
    expect(url.searchParams.get('idUtilizador')).toBe('7');
    expect(opcoes.headers['X-Internal-Api-Key']).toBe('chave');
    expect(opcoes.headers['x-correlation-id']).toBe('pedido-1');
  });

  it.each([
    ['500', { estado: 500, corpo: { codigo: 'ERRO_INTERNO' } }],
    ['401 (chave errada)', { estado: 401, corpo: { codigo: 'NAO_AUTORIZADO' } }],
    ['resposta sem favoritos', { corpo: { pecas: 1, conjuntos: 0, usos: 0 } }],
    ['contador negativo', { corpo: { ...STATS, pecas: -1 } }],
  ])('%s → 503', async (_caso, resposta) => {
    await expect(montar(resposta).sapi.contadores(7)).rejects.toMatchObject(servicoIndisponivel);
  });
});

describe('cliente da Wardrobe SAPI: listarPecas (GET /pieces)', () => {
  it('passa os filtros e o idUtilizador; devolve os itens e o total do X-Total-Count', async () => {
    const { sapi, pedido } = montar({ corpo: { items: [{ idPeca: 1 }] }, cabecalhos: { 'X-Total-Count': '31' } });
    const resultado = await sapi.listarPecas(7, { q: 'casaco', favorita: true, page: 2, size: 10 });
    expect(resultado).toEqual({ itens: [{ idPeca: 1 }], total: 31 });
    expect(Object.fromEntries(pedido().url.searchParams)).toEqual({
      q: 'casaco',
      favorita: 'true',
      page: '2',
      size: '10',
      idUtilizador: '7',
    });
  });

  it('o idUtilizador do X-User-Id ganha a um idUtilizador vindo dos filtros', async () => {
    const { sapi, pedido } = montar({ corpo: { items: [] }, cabecalhos: { 'X-Total-Count': '0' } });
    await sapi.listarPecas(7, { idUtilizador: 8 });
    expect(pedido().url.searchParams.getAll('idUtilizador')).toEqual(['7']);
  });

  it('sem X-Total-Count ou sem items → 503', async () => {
    await expect(montar({ corpo: { items: [] } }).sapi.listarPecas(7, {})).rejects.toMatchObject(servicoIndisponivel);
    await expect(montar({ corpo: {}, cabecalhos: { 'X-Total-Count': '0' } }).sapi.listarPecas(7, {})).rejects.toMatchObject(
      servicoIndisponivel,
    );
  });

  it('422 da SAPI num GET quer dizer um bug da PAPI → 503', async () => {
    const resposta = { estado: 422, corpo: { codigo: 'VALIDACAO', campos: [{ campo: 'estacao', erro: 'x' }] } };
    await expect(montar(resposta).sapi.listarPecas(7, {})).rejects.toMatchObject(servicoIndisponivel);
  });
});

describe('cliente da Wardrobe SAPI: obterPeca (GET /pieces/{idPeca})', () => {
  it('200 → a peça; 404 → null', async () => {
    const { sapi, pedido } = montar({ corpo: PECA }, { estado: 404, corpo: { codigo: 'NAO_ENCONTRADO' } });
    expect(await sapi.obterPeca(7, 42)).toEqual(PECA);
    expect(pedido().url.pathname).toBe('/api/v1/pieces/42');
    expect(pedido().url.searchParams.get('idUtilizador')).toBe('7');
    expect(await sapi.obterPeca(7, 43)).toBeNull();
  });

  it('resposta sem idPeca ou 500 → 503', async () => {
    await expect(montar({ corpo: {} }).sapi.obterPeca(7, 42)).rejects.toMatchObject(servicoIndisponivel);
    await expect(montar({ estado: 500 }).sapi.obterPeca(7, 42)).rejects.toMatchObject(servicoIndisponivel);
  });
});

describe('cliente da Wardrobe SAPI: criarPeca (POST /pieces)', () => {
  const DADOS = { foto: 'pecas/7/a.jpg', nome: 'Casaco', idCategoria: 3, estacao: ['inverno'], corNome: 'azul', corCodigo: '#000000' };

  it('envia os dados com o idUtilizador (o do X-User-Id ganha a um do corpo) e devolve a peça criada', async () => {
    const { sapi, pedido } = montar({ estado: 201, corpo: PECA });
    expect(await sapi.criarPeca(7, { ...DADOS, idUtilizador: 8 })).toEqual(PECA);
    expect(pedido().opcoes.method).toBe('POST');
    expect(pedido().corpo).toEqual({ ...DADOS, idUtilizador: 7 });
  });

  it('404 FOTO_INVALIDA passa para fora com o código do contrato', async () => {
    const resposta = { estado: 404, corpo: { codigo: 'FOTO_INVALIDA', mensagem: 'x' } };
    await expect(montar(resposta).sapi.criarPeca(7, DADOS)).rejects.toMatchObject({
      estado: 404,
      codigo: 'FOTO_INVALIDA',
      message: 'Foto inexistente ou de outro utilizador',
    });
  });

  it('422 de categoria ou etiqueta inexistente passa tal como veio', async () => {
    const campos = [
      { campo: 'idCategoria', erro: 'categoria inexistente' },
      { campo: 'etiquetasMeteo', erro: 'etiqueta meteorológica inexistente' },
    ];
    await expect(montar({ estado: 422, corpo: { codigo: 'VALIDACAO', campos } }).sapi.criarPeca(7, DADOS)).rejects.toMatchObject({
      estado: 422,
      codigo: 'VALIDACAO',
      campos,
    });
  });

  it.each([
    ['422 de formato (a PAPI já validou: é um bug)', { estado: 422, corpo: { codigo: 'VALIDACAO', campos: [{ campo: 'nome', erro: 'x' }] } }],
    ['422 de utilizador inexistente (o X-User-Id veio da EAPI)', { estado: 422, corpo: { campos: [{ campo: 'idUtilizador', erro: 'x' }] } }],
    ['422 sem campos', { estado: 422, corpo: { codigo: 'VALIDACAO' } }],
    ['404 sem FOTO_INVALIDA', { estado: 404, corpo: { codigo: 'NAO_ENCONTRADO' } }],
    ['201 sem idPeca', { estado: 201, corpo: {} }],
  ])('%s → 503', async (_caso, resposta) => {
    await expect(montar(resposta).sapi.criarPeca(7, DADOS)).rejects.toMatchObject(servicoIndisponivel);
  });
});

describe('cliente da Wardrobe SAPI: alterarPeca (PATCH /pieces/{idPeca})', () => {
  it('envia só as alterações, com o idUtilizador na consulta; 200 → a peça', async () => {
    const { sapi, pedido } = montar({ corpo: PECA });
    expect(await sapi.alterarPeca(7, 42, { nome: 'Novo' })).toEqual(PECA);
    expect(pedido().opcoes.method).toBe('PATCH');
    expect(pedido().url.pathname).toBe('/api/v1/pieces/42');
    expect(pedido().url.searchParams.get('idUtilizador')).toBe('7');
    expect(pedido().corpo).toEqual({ nome: 'Novo' });
  });

  it('404 NAO_ENCONTRADO → null; FOTO_INVALIDA e 422 de referência passam para fora', async () => {
    expect(await montar({ estado: 404, corpo: { codigo: 'NAO_ENCONTRADO' } }).sapi.alterarPeca(7, 42, { nome: 'x' })).toBeNull();
    await expect(
      montar({ estado: 404, corpo: { codigo: 'FOTO_INVALIDA' } }).sapi.alterarPeca(7, 42, { foto: 'x' }),
    ).rejects.toMatchObject({ codigo: 'FOTO_INVALIDA' });
    await expect(
      montar({ estado: 422, corpo: { campos: [{ campo: 'idCategoria', erro: 'categoria inexistente' }] } }).sapi.alterarPeca(7, 42, {
        idCategoria: 99,
      }),
    ).rejects.toMatchObject({ estado: 422, campos: [{ campo: 'idCategoria', erro: 'categoria inexistente' }] });
  });

  it('500 → 503', async () => {
    await expect(montar({ estado: 500 }).sapi.alterarPeca(7, 42, { nome: 'x' })).rejects.toMatchObject(servicoIndisponivel);
  });
});

describe('cliente da Wardrobe SAPI: enviarFoto (POST /photos, ADD-01)', () => {
  const BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  const FOTO = { foto: 'pecas/7/abc.png', url: 'https://supabase/assinado' };

  it('envia a imagem em multipart (campo «ficheiro», tipo do formato) com tipo=peca e o idUtilizador', async () => {
    const { sapi, fetch } = montar({ estado: 201, corpo: { ...FOTO, extra: 1 } });
    expect(await sapi.enviarFoto(7, { bytes: BYTES, formato: 'png' })).toEqual(FOTO);

    const [url, opcoes] = fetch.mock.calls[0];
    const destino = new URL(url);
    expect(opcoes.method).toBe('POST');
    expect(destino.pathname).toBe('/api/v1/photos');
    expect(Object.fromEntries(destino.searchParams)).toEqual({ idUtilizador: '7', tipo: 'peca' });
    expect(opcoes.headers['X-Internal-Api-Key']).toBe('chave');
    // O Content-Type (com o boundary) é o fetch que o põe, a partir do FormData
    expect(opcoes.headers['Content-Type']).toBeUndefined();
    const ficheiro = opcoes.body.get('ficheiro');
    expect(ficheiro).toMatchObject({ type: 'image/png', name: 'foto.png' });
    expect(Buffer.from(await ficheiro.arrayBuffer())).toEqual(BYTES);
  });

  it.each([
    ['413 FICHEIRO_GRANDE', { estado: 413, corpo: { codigo: 'FICHEIRO_GRANDE' } }, { estado: 413, codigo: 'FICHEIRO_GRANDE' }],
    ['415 FORMATO_INVALIDO', { estado: 415, corpo: { codigo: 'FORMATO_INVALIDO' } }, { estado: 415, codigo: 'FORMATO_INVALIDO' }],
    ['422 (a PAPI enviou mal)', { estado: 422, corpo: { codigo: 'VALIDACAO', campos: [{ campo: 'tipo' }] } }, servicoIndisponivel],
    ['413 sem o código do contrato (proxy)', { estado: 413, corpo: null }, servicoIndisponivel],
    ['503 (Supabase em baixo)', { estado: 503, corpo: { codigo: 'SERVICO_INDISPONIVEL' } }, servicoIndisponivel],
    ['201 sem url', { estado: 201, corpo: { foto: 'pecas/7/abc.png' } }, servicoIndisponivel],
  ])('%s', async (_caso, resposta, erro) => {
    await expect(montar(resposta).sapi.enviarFoto(7, { bytes: BYTES, formato: 'jpeg' })).rejects.toMatchObject(erro);
  });

  it('tem um tempo limite próprio, maior que o dos pedidos JSON (503 se a SAPI não responder a tempo)', async () => {
    const lento = vi.fn((url, { signal }) => new Promise((_, rejeitar) => signal.addEventListener('abort', () => rejeitar(signal.reason))));
    const sapi = criarClienteWardrobeSapi({ url: URL_SAPI, chaveInterna: 'chave', timeoutMs: 1, timeoutFotosMs: 30, fetch: lento });
    const erro = await sapi.enviarFoto(7, { bytes: BYTES, formato: 'jpeg' }).catch((e) => e);
    expect(erro).toMatchObject(servicoIndisponivel);
    expect(erro.causa).toMatch(/sem resposta em 30 ms/);
  });
});

describe('cliente da Wardrobe SAPI: exportação (GET /export, PER-07)', () => {
  const EXPORTACAO = { pecas: [{ idPeca: 42 }], conjuntos: [], historico: [], eventos: [] };

  it('pede com o idUtilizador e devolve as quatro listas', async () => {
    const { sapi, pedido } = montar({ corpo: { ...EXPORTACAO, extra: 1 } });
    expect(await sapi.exportar(7)).toEqual(EXPORTACAO);
    expect(pedido().url.pathname).toBe('/api/v1/export');
    expect(pedido().url.searchParams.get('idUtilizador')).toBe('7');
  });

  it('corpo sem as quatro listas ou erro: 503', async () => {
    await expect(montar({ corpo: { pecas: [] } }).sapi.exportar(7)).rejects.toMatchObject(servicoIndisponivel);
    await expect(montar({ estado: 500, corpo: { codigo: 'X', mensagem: 'x' } }).sapi.exportar(7)).rejects.toMatchObject(
      servicoIndisponivel,
    );
  });
});
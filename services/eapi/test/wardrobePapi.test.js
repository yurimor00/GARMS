// Cliente da Wardrobe PAPI: GET /summary (contadores do GET /me) e as peças (SCRUM-122), com um fetch falso.
// O transporte (chave interna, correlationId, timeout) já é testado no @garms/common.
import { describe, expect, it } from 'vitest';
import { criarClienteWardrobePapi, TIMEOUT_CONTADORES_MS, TIMEOUT_FOTOS_MS, TIMEOUT_PECAS_MS } from '../src/wardrobePapi.js';

function clienteCom(estado, corpo, cabecalhos = {}) {
  const pedidos = [];
  const fetch = async (url, opcoes) => {
    pedidos.push({ url, metodo: opcoes.method, cabecalhos: opcoes.headers, corpo: opcoes.body });
    return new Response(corpo === undefined ? null : JSON.stringify(corpo), { status: estado, headers: cabecalhos });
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

const PECA = { idPeca: 42, nome: 'Casaco', favorita: false, usos: 5 };

describe('Wardrobe PAPI: obterResumoFavoritos (GET /favourites/summary, PER-04)', () => {
  it('200: devolve só pecas e conjuntos e envia o X-User-Id', async () => {
    const { cliente, pedidos } = clienteCom(200, { pecas: 6, conjuntos: 2, extra: 'x' });
    expect(await cliente.obterResumoFavoritos(7)).toEqual({ pecas: 6, conjuntos: 2 });
    expect(pedidos[0]).toMatchObject({ metodo: 'GET', url: 'http://wardrobe-papi:3006/api/v1/favourites/summary' });
    expect(pedidos[0].cabecalhos['X-User-Id']).toBe('7');
  });

  it.each([
    ['500', 500, { codigo: 'ERRO_INTERNO', mensagem: 'x' }],
    ['200 sem conjuntos', 200, { pecas: 3 }],
    ['200 com um número negativo', 200, { pecas: -1, conjuntos: 0 }],
  ])('%s: 503', async (_, estado, corpo) => {
    const { cliente } = clienteCom(estado, corpo);
    await expect(cliente.obterResumoFavoritos(7)).rejects.toMatchObject({ estado: 503 });
  });
});

describe('Wardrobe PAPI: peças', () => {
  it('tempo limite de 5 s nas peças (a página espera por elas)', () => {
    expect(TIMEOUT_PECAS_MS).toBe(5000);
  });

  describe('listarPecas (WDB-01)', () => {
    it('200: itens e total do X-Total-Count; só passam os filtros do contrato', async () => {
      const { cliente, pedidos } = clienteCom(200, { items: [PECA] }, { 'X-Total-Count': '34' });
      const resultado = await cliente.listarPecas(7, { q: 'casaco', page: '2', outro: 'x' });
      expect(resultado).toEqual({ itens: [PECA], total: 34 });
      expect(pedidos[0].url).toBe('http://wardrobe-papi:3006/api/v1/pieces?q=casaco&page=2');
      expect(pedidos[0].cabecalhos['X-User-Id']).toBe('7');
    });

    it('sem filtros: o URL não leva "?"', async () => {
      const { cliente, pedidos } = clienteCom(200, { items: [] }, { 'X-Total-Count': '0' });
      expect(await cliente.listarPecas(7)).toEqual({ itens: [], total: 0 });
      expect(pedidos[0].url).toBe('http://wardrobe-papi:3006/api/v1/pieces');
    });

    it('422 com campos: passa para a app', async () => {
      const corpo = { codigo: 'VALIDACAO', mensagem: 'Há campos inválidos.', campos: [{ campo: 'size', erro: 'entre 1 e 100' }] };
      const { cliente } = clienteCom(422, corpo);
      await expect(cliente.listarPecas(7, { size: '500' })).rejects.toMatchObject({
        estado: 422,
        codigo: 'VALIDACAO',
        campos: corpo.campos,
      });
    });

    it.each([
      ['200 sem X-Total-Count', 200, { items: [] }, {}],
      ['200 sem items', 200, {}, { 'X-Total-Count': '0' }],
      ['500', 500, { codigo: 'ERRO_INTERNO', mensagem: 'x' }, {}],
    ])('%s: 503', async (_, estado, corpo, cabecalhos) => {
      const { cliente } = clienteCom(estado, corpo, cabecalhos);
      await expect(cliente.listarPecas(7)).rejects.toMatchObject({ estado: 503, causa: expect.stringContaining('GET /pieces') });
    });
  });

  describe('criarPeca (ADD-02)', () => {
    it('201: PecaCriada; o corpo vai tal como veio', async () => {
      const { cliente, pedidos } = clienteCom(201, { idPeca: 42, estadoFoto: 'pendente' });
      expect(await cliente.criarPeca(7, { nome: 'Casaco' })).toEqual({ idPeca: 42, estadoFoto: 'pendente' });
      expect(pedidos[0]).toMatchObject({ metodo: 'POST', url: 'http://wardrobe-papi:3006/api/v1/pieces' });
      expect(JSON.parse(pedidos[0].corpo)).toEqual({ nome: 'Casaco' });
    });

    it('404 FOTO_INVALIDA: passa para a app, sem campos', async () => {
      const { cliente } = clienteCom(404, { codigo: 'FOTO_INVALIDA', mensagem: 'A foto não existe ou não é do utilizador' });
      const erro = await cliente.criarPeca(7, {}).catch((e) => e);
      expect(erro).toMatchObject({ estado: 404, codigo: 'FOTO_INVALIDA' });
      expect(erro.campos).toBeUndefined();
    });

    it('201 com a Peca inteira (contrato da PAPI): devolve só a PecaCriada (contrato da EAPI)', async () => {
      const { cliente } = clienteCom(201, { ...PECA, estadoFoto: 'pendente', fotoUrl: 'https://x/y.jpg' });
      expect(await cliente.criarPeca(7, {})).toEqual({ idPeca: 42, estadoFoto: 'pendente' });
    });

    it('201 sem estadoFoto: 503', async () => {
      const { cliente } = clienteCom(201, { idPeca: 42 });
      await expect(cliente.criarPeca(7, {})).rejects.toMatchObject({ estado: 503 });
    });

    it('201 sem idPeca: 503', async () => {
      const { cliente } = clienteCom(201, { estadoFoto: 'pendente' });
      await expect(cliente.criarPeca(7, {})).rejects.toMatchObject({ estado: 503 });
    });
  });

  describe('obterPeca, alterarPeca, eliminarPeca, marcarPecaFavorita', () => {
    it('obterPeca (WDB-03): 200 com a Peca', async () => {
      const { cliente, pedidos } = clienteCom(200, PECA);
      expect(await cliente.obterPeca(7, 42)).toEqual(PECA);
      expect(pedidos[0]).toMatchObject({ metodo: 'GET', url: 'http://wardrobe-papi:3006/api/v1/pieces/42' });
    });

    it('obterPeca: 404 NAO_ENCONTRADO passa para a app', async () => {
      const { cliente } = clienteCom(404, { codigo: 'NAO_ENCONTRADO', mensagem: 'Recurso não encontrado.' });
      await expect(cliente.obterPeca(7, 42)).rejects.toMatchObject({ estado: 404, codigo: 'NAO_ENCONTRADO' });
    });

    it('obterPeca: 404 sem corpo no formato Erro (ex.: proxy) é 503, não um 404 inventado', async () => {
      const { cliente } = clienteCom(404, undefined);
      await expect(cliente.obterPeca(7, 42)).rejects.toMatchObject({ estado: 503 });
    });

    it('alterarPeca (WDB-04): PATCH com as alterações, 200 com a Peca', async () => {
      const { cliente, pedidos } = clienteCom(200, { ...PECA, nome: 'Novo' });
      expect(await cliente.alterarPeca(7, 42, { nome: 'Novo' })).toMatchObject({ nome: 'Novo' });
      expect(pedidos[0]).toMatchObject({ metodo: 'PATCH', url: 'http://wardrobe-papi:3006/api/v1/pieces/42' });
      expect(JSON.parse(pedidos[0].corpo)).toEqual({ nome: 'Novo' });
    });

    it('eliminarPeca (WDB-06): 204', async () => {
      const { cliente, pedidos } = clienteCom(204, undefined);
      await expect(cliente.eliminarPeca(7, 42)).resolves.toBeUndefined();
      expect(pedidos[0]).toMatchObject({ metodo: 'DELETE', url: 'http://wardrobe-papi:3006/api/v1/pieces/42' });
    });

    it('eliminarPeca: 200 em vez de 204 é inesperado (503)', async () => {
      const { cliente } = clienteCom(200, {});
      await expect(cliente.eliminarPeca(7, 42)).rejects.toMatchObject({ estado: 503 });
    });

    it('marcarPecaFavorita (WDB-05): PUT .../favourite, devolve só { favorita }', async () => {
      const { cliente, pedidos } = clienteCom(200, { favorita: true, extra: 1 });
      expect(await cliente.marcarPecaFavorita(7, 42, { favorita: true })).toEqual({ favorita: true });
      expect(pedidos[0]).toMatchObject({ metodo: 'PUT', url: 'http://wardrobe-papi:3006/api/v1/pieces/42/favourite' });
    });

    it('marcarPecaFavorita: 200 sem favorita booleana é 503', async () => {
      const { cliente } = clienteCom(200, { favorita: 'sim' });
      await expect(cliente.marcarPecaFavorita(7, 42, { favorita: true })).rejects.toMatchObject({ estado: 503 });
    });

    it('401 da chave interna: 503 (não é culpa do utilizador)', async () => {
      const { cliente } = clienteCom(401, { codigo: 'NAO_AUTORIZADO', mensagem: 'x' });
      await expect(cliente.obterPeca(7, 42)).rejects.toMatchObject({ estado: 503 });
    });
  });
});

describe('Wardrobe PAPI: enviarFoto (ADD-01 POST /photos)', () => {
  const MULTIPART = { dados: new Uint8Array([1, 2, 3]), tipo: 'multipart/form-data; boundary=----abc' };
  const FOTO = { foto: 'pecas/7/abc.jpg', url: 'https://storage/assinado' };

  it('201: reencaminha os bytes e o Content-Type tal como vieram, com o X-User-Id; devolve a Foto', async () => {
    const { cliente, pedidos } = clienteCom(201, { ...FOTO, extra: 'ignorado' });
    expect(await cliente.enviarFoto(7, MULTIPART)).toEqual(FOTO);
    expect(pedidos[0]).toMatchObject({ metodo: 'POST', url: 'http://wardrobe-papi:3006/api/v1/photos', corpo: MULTIPART.dados });
    expect(pedidos[0].cabecalhos).toMatchObject({ 'X-User-Id': '7', 'Content-Type': MULTIPART.tipo });
  });

  it.each([
    [413, 'FICHEIRO_GRANDE', 'Ficheiro maior que 5 MB'],
    [415, 'FORMATO_INVALIDO', 'Formato não suportado'],
  ])('%i %s da Wardrobe PAPI passa para a app', async (estado, codigo, mensagem) => {
    const { cliente } = clienteCom(estado, { codigo, mensagem });
    await expect(cliente.enviarFoto(7, MULTIPART)).rejects.toMatchObject({ estado, codigo, message: mensagem });
  });

  it.each([
    ['422 (a EAPI não tem 422 neste endpoint)', 422, { codigo: 'VALIDACAO', mensagem: 'x', campos: [] }],
    ['404', 404, { codigo: 'NAO_ENCONTRADO', mensagem: 'x' }],
    ['413 sem Erro (página de um proxy)', 413, undefined],
    ['503 da PAPI', 503, { codigo: 'SERVICO_INDISPONIVEL', mensagem: 'x' }],
    ['201 sem url', 201, { foto: 'pecas/7/abc.jpg' }],
  ])('%s: 503', async (_, estado, corpo) => {
    const { cliente } = clienteCom(estado, corpo);
    await expect(cliente.enviarFoto(7, MULTIPART)).rejects.toMatchObject({ estado: 503, codigo: 'SERVICO_INDISPONIVEL' });
  });

  it('tempo limite de 20 s (o upload passa por três serviços e pelo Supabase)', () => {
    expect(TIMEOUT_FOTOS_MS).toBe(20000);
  });
});

describe('Wardrobe PAPI: exportar (PER-07 GET /export)', () => {
  const EXPORTACAO = { pecas: [{ idPeca: 42 }], conjuntos: [], historico: [], eventos: [] };

  it('200: devolve as quatro listas e envia o X-User-Id', async () => {
    const { cliente, pedidos } = clienteCom(200, { ...EXPORTACAO, extra: 1 });
    expect(await cliente.exportar(7)).toEqual(EXPORTACAO);
    expect(pedidos[0]).toMatchObject({ metodo: 'GET', url: 'http://wardrobe-papi:3006/api/v1/export' });
    expect(pedidos[0].cabecalhos['X-User-Id']).toBe('7');
  });

  it.each([
    ['200 sem uma das listas', 200, { pecas: [], conjuntos: [], historico: [] }],
    ['503', 503, { codigo: 'SERVICO_INDISPONIVEL', mensagem: 'x' }],
  ])('%s: 503 (tudo ou nada)', async (_, estado, corpo) => {
    await expect(clienteCom(estado, corpo).cliente.exportar(7)).rejects.toMatchObject({ estado: 503 });
  });
});
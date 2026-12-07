// Testes das fotos (SCRUM-120, ADD-01): caminhos, preparação da imagem com o sharp, cliente do Supabase Storage
// com um fetch falso (sem rede) e rotas /photos. O bucket real é testado nos testes de API (tests/api).
import sharp from 'sharp';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { criarLogger } from '@garms/common';
import { criarApp } from '../src/app.js';
import {
  caminhoDoUtilizador,
  caminhoMiniatura,
  criarFotosSemArmazenamento,
  criarFotosSupabase,
  prepararImagem,
} from '../src/fotos.js';
import { criarFotosFalsas } from './ajuda/fotosFalsas.js';

const logger = criarLogger({ servico: 'wardrobe-sapi', nivel: 'silent' });
const CHAVE = 'chave-de-teste';
const SUPABASE = 'https://projeto.supabase.co';
const STORAGE = `${SUPABASE}/storage/v1`;

/** Imagem gerada pelo sharp (cor lisa), no formato pedido. */
function gerarImagem({ largura = 64, altura = 32, formato = 'jpeg', exif, orientacao } = {}) {
  let imagem = sharp({ create: { width: largura, height: altura, channels: 3, background: '#336699' } });
  if (exif) imagem = imagem.withExif(exif);
  if (orientacao) imagem = imagem.withMetadata({ orientation: orientacao });
  return imagem.toFormat(formato).toBuffer();
}

describe('Wardrobe SAPI: caminhos das fotos', () => {
  it('aceita uma foto na pasta do próprio utilizador', () => {
    expect(caminhoDoUtilizador('pecas/7/2b1f0c.jpg', 7)).toBe(true);
  });

  it.each([
    'pecas/8/2b1f0c.jpg', // pasta de outra pessoa
    'pecas/77/2b1f0c.jpg', // 77 começa por 7, mas não é a pasta 7
    'pecas/7/../8/x.jpg', // tentativa de sair da pasta
    'pecas/7/sub/x.jpg', // subpastas
    'pecas/7/.escondido',
    'pecas/7/',
    'avatares/7/x.jpg', // um avatar não serve de foto de peça
    42,
  ])('recusa %s', (caminho) => {
    expect(caminhoDoUtilizador(caminho, 7)).toBe(false);
  });

  it('a miniatura fica ao lado da foto, com _thumb.webp', () => {
    expect(caminhoMiniatura('pecas/7/abc.jpg')).toBe('pecas/7/abc_thumb.webp');
    expect(caminhoMiniatura('pecas/7/abc.webp')).toBe('pecas/7/abc_thumb.webp');
  });
});

describe('Wardrobe SAPI: prepararImagem (sharp)', () => {
  it('reduz o lado maior até 2000 px nas peças e gera a miniatura WebP de 400 px', async () => {
    const { original, miniatura } = await prepararImagem(await gerarImagem({ largura: 3000, altura: 1500 }), 'jpeg', 'peca');

    expect(await sharp(original).metadata()).toMatchObject({ format: 'jpeg', width: 2000, height: 1000 });
    expect(await sharp(miniatura).metadata()).toMatchObject({ format: 'webp', width: 400, height: 200 });
  });

  it('não aumenta imagens pequenas e mantém o formato (PNG continua PNG)', async () => {
    const { original, miniatura } = await prepararImagem(await gerarImagem({ formato: 'png' }), 'png', 'peca');
    expect(await sharp(original).metadata()).toMatchObject({ format: 'png', width: 64, height: 32 });
    expect(await sharp(miniatura).metadata()).toMatchObject({ width: 64, height: 32 });
  });

  it('avatar: lado maior até 512 px e sem miniatura', async () => {
    const { original, miniatura } = await prepararImagem(await gerarImagem({ largura: 1024, altura: 1024, formato: 'webp' }), 'webp', 'avatar');
    expect(await sharp(original).metadata()).toMatchObject({ format: 'webp', width: 512, height: 512 });
    expect(miniatura).toBeNull();
  });

  it('tira os metadados (EXIF) e roda a imagem pela orientação antes de a tirar', async () => {
    const entrada = await gerarImagem({ largura: 60, altura: 20, exif: { IFD0: { Artist: 'GPS e dados pessoais' } }, orientacao: 6 });
    expect((await sharp(entrada).metadata()).exif).toBeDefined();

    const { original } = await prepararImagem(entrada, 'jpeg', 'peca');
    const metadados = await sharp(original).metadata();
    expect(metadados.exif).toBeUndefined();
    expect(metadados.orientation).toBeUndefined();
    // Orientação 6 = rodada 90°: a imagem fica de pé
    expect(metadados).toMatchObject({ width: 20, height: 60 });
  });

  it('415 FORMATO_INVALIDO se o ficheiro só começar como uma imagem (corrompido)', async () => {
    const corrompido = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 7)]);
    await expect(prepararImagem(corrompido, 'jpeg', 'peca')).rejects.toMatchObject({ estado: 415, codigo: 'FORMATO_INVALIDO' });
  });
});

/**
 * fetch falso: regista cada pedido e responde com o que a função `responder` devolver
 * (um Response, ou um Error para simular a rede em baixo).
 */
function fetchFalso(responder = () => new Response(null, { status: 200 })) {
  const pedidos = [];
  const fn = vi.fn(async (url, opcoes) => {
    const pedido = { url, metodo: opcoes.method, cabecalhos: opcoes.headers, corpo: opcoes.body };
    pedidos.push(pedido);
    const resposta = await responder(pedido);
    if (resposta instanceof Error) throw resposta;
    return resposta;
  });
  return { fn, pedidos };
}

const json = (dados, status = 200) => new Response(JSON.stringify(dados), { status, headers: { 'Content-Type': 'application/json' } });
const corpoJson = (pedido) => JSON.parse(pedido.corpo);

/** Responde como o Storage a assinar: devolve um link relativo para cada caminho. */
function assinarTudo(pedido) {
  return json(corpoJson(pedido).paths.map((path) => ({ path, signedURL: `/object/sign/fotos/${path}?token=t`, error: null })));
}

function supabase(responder) {
  const falso = fetchFalso(responder);
  const fotos = criarFotosSupabase({ url: `${SUPABASE}/`, chave: 'segredo', bucket: 'fotos', fetch: falso.fn });
  return { fotos, ...falso };
}

describe('Wardrobe SAPI: cliente do Supabase Storage', () => {
  it('recusa arrancar sem url, chave ou bucket', () => {
    expect(() => criarFotosSupabase({ url: SUPABASE, chave: '', bucket: 'fotos' })).toThrow(/SUPABASE_SERVICE_KEY/);
  });

  it('assinar: um só pedido para a lista toda (sem repetidos), com a chave nos dois cabeçalhos', async () => {
    const { fotos, pedidos } = supabase(assinarTudo);
    const links = await fotos.assinar(['pecas/7/a.jpg', 'pecas/7/b.jpg', 'pecas/7/a.jpg']);

    expect(pedidos).toHaveLength(1);
    expect(pedidos[0]).toMatchObject({ url: `${STORAGE}/object/sign/fotos`, metodo: 'POST' });
    expect(pedidos[0].cabecalhos).toEqual({ apikey: 'segredo', Authorization: 'Bearer segredo', 'Content-Type': 'application/json' });
    expect(corpoJson(pedidos[0])).toEqual({ expiresIn: 3600, paths: ['pecas/7/a.jpg', 'pecas/7/b.jpg'] });
    expect(links.get('pecas/7/a.jpg')).toBe(`${STORAGE}/object/sign/fotos/pecas/7/a.jpg?token=t`);
  });

  it('assinar: ficheiro em falta fica com null; lista vazia não faz pedido nenhum', async () => {
    const { fotos, pedidos } = supabase(() => json([{ path: 'pecas/7/x.jpg', signedURL: null, error: 'Either the object does not exist' }]));
    expect((await fotos.assinar(['pecas/7/x.jpg'])).get('pecas/7/x.jpg')).toBeNull();
    expect(await fotos.assinar([])).toEqual(new Map());
    expect(pedidos).toHaveLength(1);
  });

  it('guardar (peça): envia primeiro a miniatura WebP, depois a foto, e devolve { foto, url }', async () => {
    const { fotos, pedidos } = supabase((pedido) => (pedido.url.includes('/object/sign/') ? assinarTudo(pedido) : json({ Key: 'ok' })));
    const resultado = await fotos.guardar(7, 'peca', { bytes: await gerarImagem(), formato: 'jpeg' });

    expect(resultado.foto).toMatch(/^pecas\/7\/[0-9a-f-]{36}\.jpg$/);
    expect(resultado.url).toBe(`${STORAGE}/object/sign/fotos/${resultado.foto}?token=t`);
    const [miniatura, foto, assinatura] = pedidos;
    expect(miniatura).toMatchObject({ metodo: 'POST', url: `${STORAGE}/object/fotos/${caminhoMiniatura(resultado.foto)}` });
    expect(miniatura.cabecalhos['Content-Type']).toBe('image/webp');
    expect(foto).toMatchObject({ metodo: 'POST', url: `${STORAGE}/object/fotos/${resultado.foto}` });
    expect(foto.cabecalhos['Content-Type']).toBe('image/jpeg');
    expect(corpoJson(assinatura).paths).toEqual([resultado.foto]);
  });

  it('guardar (avatar): só a foto, na pasta avatares, com a extensão do formato detetado', async () => {
    const { fotos, pedidos } = supabase((pedido) => (pedido.url.includes('/object/sign/') ? assinarTudo(pedido) : json({})));
    const { foto } = await fotos.guardar(7, 'avatar', { bytes: await gerarImagem({ formato: 'png' }), formato: 'png' });
    expect(foto).toMatch(/^avatares\/7\/[0-9a-f-]{36}\.png$/);
    expect(pedidos.filter((p) => p.url.includes('/object/fotos/'))).toHaveLength(1);
  });

  it('guardar: 503 com a causa se o Supabase recusar o envio ou não assinar a foto', async () => {
    const recusa = supabase(() => new Response('{"error":"Payload too large"}', { status: 413 }));
    const erro = await recusa.fotos.guardar(7, 'peca', { bytes: await gerarImagem(), formato: 'jpeg' }).catch((e) => e);
    expect(erro).toMatchObject({ estado: 503, codigo: 'SERVICO_INDISPONIVEL' });
    expect(erro.causa).toMatch(/Supabase respondeu 413 a enviar: .*Payload too large/);

    const semLink = supabase((pedido) => (pedido.url.includes('/object/sign/') ? json([]) : json({})));
    await expect(semLink.fotos.guardar(7, 'peca', { bytes: await gerarImagem(), formato: 'jpeg' })).rejects.toMatchObject({
      estado: 503,
      causa: 'Supabase não assinou a foto acabada de gravar',
    });
  });

  it('fotoDoUtilizador: HEAD ao ficheiro; 200 = existe, 400 ou 404 = não existe', async () => {
    const respostas = [200, 400, 404];
    const { fotos, pedidos } = supabase(() => new Response(null, { status: respostas.shift() }));

    expect(await fotos.fotoDoUtilizador('pecas/7/a b.jpg', 7)).toBe(false); // nome inválido: nem pergunta
    expect(await fotos.fotoDoUtilizador('pecas/7/a.jpg', 7)).toBe(true);
    expect(await fotos.fotoDoUtilizador('pecas/7/b.jpg', 7)).toBe(false);
    expect(await fotos.fotoDoUtilizador('pecas/7/c.jpg', 7)).toBe(false);
    expect(pedidos.map((p) => `${p.metodo} ${p.url}`)).toEqual([
      `HEAD ${STORAGE}/object/fotos/pecas/7/a.jpg`,
      `HEAD ${STORAGE}/object/fotos/pecas/7/b.jpg`,
      `HEAD ${STORAGE}/object/fotos/pecas/7/c.jpg`,
    ]);
    expect(pedidos[0].corpo).toBeUndefined();
  });

  it('fotoDoUtilizador: outro erro do Storage é 503 (não se grava a peça sem saber)', async () => {
    const { fotos } = supabase(() => new Response(null, { status: 500 }));
    await expect(fotos.fotoDoUtilizador('pecas/7/a.jpg', 7)).rejects.toMatchObject({
      estado: 503,
      causa: 'Supabase respondeu 500 a confirmar a foto',
    });
  });

  it('apagarDoUtilizador: lista as pastas pecas e avatares (todas as páginas) e apaga em lotes de 1000', async () => {
    const pagina = (n, prefixo) => Array.from({ length: n }, (_, i) => ({ name: `${prefixo}${i}.jpg`, id: `${prefixo}${i}` }));
    const listas = {
      'pecas/7/': [pagina(1000, 'p'), [...pagina(2, 'q'), { name: 'pasta', id: null }]],
      'avatares/7/': [pagina(1, 'a')],
    };
    const { fotos, pedidos } = supabase((pedido) => {
      if (pedido.url.endsWith('/object/list/fotos')) return json(listas[corpoJson(pedido).prefix].shift());
      return json([]);
    });

    expect(await fotos.apagarDoUtilizador(7)).toBe(1003);

    const listar = pedidos.filter((p) => p.url.endsWith('/object/list/fotos')).map(corpoJson);
    expect(listar).toEqual([
      { prefix: 'pecas/7/', limit: 1000, offset: 0 },
      { prefix: 'pecas/7/', limit: 1000, offset: 1000 },
      { prefix: 'avatares/7/', limit: 1000, offset: 0 },
    ]);
    const apagar = pedidos.filter((p) => p.metodo === 'DELETE');
    expect(apagar.map((p) => p.url)).toEqual([`${STORAGE}/object/fotos`, `${STORAGE}/object/fotos`]);
    expect(apagar.map((p) => corpoJson(p).prefixes.length)).toEqual([1000, 3]);
    expect(corpoJson(apagar[1]).prefixes).toEqual(['pecas/7/q0.jpg', 'pecas/7/q1.jpg', 'avatares/7/a0.jpg']);
  });

  it('apagarDoUtilizador: sem fotos não apaga nada', async () => {
    const { fotos, pedidos } = supabase(() => json([]));
    expect(await fotos.apagarDoUtilizador(7)).toBe(0);
    expect(pedidos.some((p) => p.metodo === 'DELETE')).toBe(false);
  });

  it('rede em baixo ou sem resposta a tempo: 503 com a causa (sem a query string)', async () => {
    const timeout = Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
    const lento = supabase(() => timeout);
    await expect(lento.fotos.assinar(['pecas/7/a.jpg'])).rejects.toMatchObject({
      estado: 503,
      causa: 'Supabase não respondeu a POST /object/sign/fotos: sem resposta em 10000 ms',
    });

    const emBaixo = supabase(() => new Error('getaddrinfo ENOTFOUND projeto.supabase.co'));
    await expect(emBaixo.fotos.fotoDoUtilizador('pecas/7/a.jpg', 7)).rejects.toMatchObject({
      causa: 'Supabase não respondeu a HEAD /object/fotos/pecas/7/a.jpg: getaddrinfo ENOTFOUND projeto.supabase.co',
    });
  });

  it('o timeout vai em cada pedido (AbortSignal)', async () => {
    const falso = fetchFalso(() => json([]));
    const fotos = criarFotosSupabase({ url: SUPABASE, chave: 'k', bucket: 'fotos', timeoutMs: 50, fetch: falso.fn });
    await fotos.apagarDoUtilizador(7);
    expect(falso.fn.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
  });
});

describe('Wardrobe SAPI: sem armazenamento (sem chaves do Supabase)', () => {
  const fotos = criarFotosSemArmazenamento();

  it('assinar devolve null para cada caminho: as listas funcionam sem imagens', async () => {
    expect(await fotos.assinar(['pecas/7/a.jpg'])).toEqual(new Map([['pecas/7/a.jpg', null]]));
  });

  it.each(['guardar', 'fotoDoUtilizador', 'apagarDoUtilizador'])('%s: 503 com a causa', async (operacao) => {
    await expect(fotos[operacao](7)).rejects.toMatchObject({ estado: 503, causa: expect.stringMatching(/não configurado/) });
  });
});

describe('POST /photos e DELETE /photos (ADD-01, PER-08)', () => {
  function montar(substituir) {
    const fotos = criarFotosFalsas(substituir);
    const app = criarApp({ logger, chaveInterna: CHAVE, fotos });
    const enviar = (query, ficheiro, nome = 'foto.jpg') => {
      const pedido = request(app).post(`/api/v1/photos${query}`).set('X-Internal-Api-Key', CHAVE);
      return ficheiro ? pedido.attach('ficheiro', ficheiro, nome) : pedido;
    };
    const apagar = (query) => request(app).delete(`/api/v1/photos${query}`).set('X-Internal-Api-Key', CHAVE);
    return { fotos, enviar, apagar };
  }

  it('201 { foto, url }: tipo peca por omissão, com o formato detetado pelos bytes', async () => {
    const { fotos, enviar } = montar();
    const imagem = await gerarImagem({ formato: 'png' });
    // O nome diz .jpg, mas os bytes são PNG: manda o que se detetou
    const res = await enviar('?idUtilizador=7', imagem, 'engano.jpg');

    expect(res.status).toBe(201);
    expect(res.body).toEqual({ foto: 'pecas/7/nova.png', url: 'https://fotos.test/pecas/7/nova.png' });
    expect(fotos.guardar).toHaveBeenCalledWith(7, 'peca', { bytes: imagem, formato: 'png' });
  });

  it('201 com tipo=avatar (PER-02)', async () => {
    const { fotos, enviar } = montar();
    const res = await enviar('?idUtilizador=7&tipo=avatar', await gerarImagem());
    expect(res.status).toBe(201);
    expect(fotos.guardar.mock.calls[0].slice(0, 2)).toEqual([7, 'avatar']);
  });

  it('413 FICHEIRO_GRANDE acima de 5 MB', async () => {
    const { fotos, enviar } = montar();
    const grande = Buffer.concat([await gerarImagem(), Buffer.alloc(5 * 1024 * 1024)]);
    const res = await enviar('?idUtilizador=7', grande);
    expect(res.status).toBe(413);
    expect(res.body).toEqual({ codigo: 'FICHEIRO_GRANDE', mensagem: 'Ficheiro maior que 5 MB' });
    expect(fotos.guardar).not.toHaveBeenCalled();
  });

  it.each([
    ['um ficheiro que não é imagem', Buffer.from('isto é um ficheiro de texto qualquer')],
    ['sem ficheiro', null],
  ])('415 FORMATO_INVALIDO com %s', async (_, ficheiro) => {
    const { fotos, enviar } = montar();
    const res = await enviar('?idUtilizador=7', ficheiro, 'nota.txt');
    expect(res.status).toBe(415);
    expect(res.body).toEqual({ codigo: 'FORMATO_INVALIDO', mensagem: 'Formato não suportado' });
    expect(fotos.guardar).not.toHaveBeenCalled();
  });

  it('422 VALIDACAO com tipo ou idUtilizador inválidos, antes de ler o ficheiro', async () => {
    const { fotos, enviar } = montar();
    const tipo = await enviar('?idUtilizador=7&tipo=capa', await gerarImagem());
    expect(tipo.status).toBe(422);
    expect(tipo.body.campos).toEqual([{ campo: 'tipo', erro: 'um de: peca, avatar' }]);

    const semUtilizador = await enviar('', await gerarImagem());
    expect(semUtilizador.status).toBe(422);
    expect(semUtilizador.body.campos.map((c) => c.campo)).toEqual(['idUtilizador']);
    expect(fotos.guardar).not.toHaveBeenCalled();
  });

  it('503 SERVICO_INDISPONIVEL se o Supabase falhar ou não estiver configurado', async () => {
    const { enviar } = montar({ guardar: criarFotosSemArmazenamento().guardar });
    const res = await enviar('?idUtilizador=7', await gerarImagem());
    expect(res.status).toBe(503);
    expect(res.body.codigo).toBe('SERVICO_INDISPONIVEL');
  });

  it('DELETE: 204 e apaga as fotos do utilizador', async () => {
    const { fotos, apagar } = montar();
    const res = await apagar('?idUtilizador=7');
    expect(res.status).toBe(204);
    expect(fotos.apagarDoUtilizador).toHaveBeenCalledWith(7);
  });

  it('DELETE: 422 sem idUtilizador', async () => {
    const { fotos, apagar } = montar();
    const res = await apagar('');
    expect(res.status).toBe(422);
    expect(fotos.apagarDoUtilizador).not.toHaveBeenCalled();
  });

  it('sem X-Internal-Api-Key: 401 (regra 1)', async () => {
    const { fotos } = montar();
    const res = await request(criarApp({ logger, chaveInterna: CHAVE, fotos })).post('/api/v1/photos?idUtilizador=7');
    expect(res.status).toBe(401);
  });
});

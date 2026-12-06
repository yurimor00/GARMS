// Rotas das peças (SCRUM-122: WDB-01, WDB-03 a WDB-06, ADD-02) pela app inteira (supertest), com uma
// Wardrobe PAPI falsa. A autenticação falsa põe o idUtilizador no pedido, como a verdadeira.
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { ErroApi, criarLogger, formatoInvalido, naoEncontrado, servicoIndisponivel, validacao } from '@garms/common';
import { criarApp } from '../src/app.js';
import { rotasPecas } from '../src/rotas/pecas.js';

const RESUMO = {
  idPeca: 42,
  nome: 'Casaco impermeável',
  categoria: { idCategoria: 3, nome: 'Casacos' },
  estacao: ['outono', 'inverno'],
  corNome: 'azul-marinho',
  corCodigo: '#1E3A8A',
  miniaturaUrl: null,
  favorita: false,
};
const PECA = {
  ...RESUMO,
  fotoUrl: 'https://storage.exemplo/pecas/7/42.jpg?assinatura=x',
  estadoFoto: 'processada',
  etiquetasMeteo: [],
  dataCriado: '2026-11-02T18:20:00Z',
  usos: 5,
};

function montar(metodos = {}) {
  const wardrobePapi = {
    listarPecas: vi.fn(async () => ({ itens: [RESUMO], total: 34 })),
    criarPeca: vi.fn(async () => ({ idPeca: 42, estadoFoto: 'pendente' })),
    obterPeca: vi.fn(async () => PECA),
    alterarPeca: vi.fn(async () => ({ ...PECA, nome: 'Casaco de chuva' })),
    eliminarPeca: vi.fn(async () => {}),
    marcarPecaFavorita: vi.fn(async () => ({ favorita: true })),
    enviarFoto: vi.fn(async () => ({ foto: 'pecas/7/abc.jpg', url: 'https://storage/assinado' })),
    ...metodos,
  };
  const autenticado = (req, _res, next) => {
    req.idUtilizador = 7;
    next();
  };
  const app = criarApp({
    logger: criarLogger({ servico: 'eapi', nivel: 'silent' }),
    autenticar: [autenticado],
    rotas: [rotasPecas({ wardrobePapi })],
  });
  return { app, wardrobePapi };
}

const falha = (erro) =>
  vi.fn(async () => {
    throw erro;
  });

describe('WDB-01 GET /api/v1/pieces', () => {
  it('200: { items } e o total em X-Total-Count, pedidos em nome do utilizador do token', async () => {
    const { app, wardrobePapi } = montar();
    const res = await request(app).get('/api/v1/pieces?q=casaco&favorita=true&page=2&size=10');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ items: [RESUMO] });
    expect(res.headers['x-total-count']).toBe('34');
    expect(wardrobePapi.listarPecas).toHaveBeenCalledWith(7, { q: 'casaco', favorita: 'true', page: '2', size: '10' });
  });

  it('lista vazia: 200 com items [] e X-Total-Count 0', async () => {
    const { app } = montar({ listarPecas: vi.fn(async () => ({ itens: [], total: 0 })) });
    const res = await request(app).get('/api/v1/pieces');
    expect(res.body).toEqual({ items: [] });
    expect(res.headers['x-total-count']).toBe('0');
  });

  it('422 da Wardrobe PAPI (filtro inválido): chega à app com os campos', async () => {
    const erro = validacao([{ campo: 'size', erro: 'entre 1 e 100' }]);
    const { app } = montar({ listarPecas: falha(erro) });
    const res = await request(app).get('/api/v1/pieces?size=500');
    expect(res.status).toBe(422);
    expect(res.body).toEqual({ codigo: 'VALIDACAO', mensagem: 'Há campos inválidos.', campos: [{ campo: 'size', erro: 'entre 1 e 100' }] });
  });

  it('Wardrobe PAPI indisponível: 503 SERVICO_INDISPONIVEL', async () => {
    const { app } = montar({ listarPecas: falha(servicoIndisponivel()) });
    const res = await request(app).get('/api/v1/pieces');
    expect(res.status).toBe(503);
    expect(res.body.codigo).toBe('SERVICO_INDISPONIVEL');
  });
});

describe('ADD-02 POST /api/v1/pieces', () => {
  const NOVA = {
    foto: 'pecas/7/2b1f0c.jpg',
    nome: 'Casaco impermeável',
    idCategoria: 3,
    estacao: ['inverno'],
    corNome: 'azul-marinho',
    corCodigo: '#1E3A8A',
  };

  it('201: PecaCriada e Location /api/v1/pieces/{idPeca}', async () => {
    const { app, wardrobePapi } = montar();
    const res = await request(app).post('/api/v1/pieces').send(NOVA);
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ idPeca: 42, estadoFoto: 'pendente' });
    expect(res.headers.location).toBe('/api/v1/pieces/42');
    expect(wardrobePapi.criarPeca).toHaveBeenCalledWith(7, NOVA);
  });

  it('sem corpo: envia {} e a Wardrobe PAPI responde 422', async () => {
    const { app, wardrobePapi } = montar({ criarPeca: falha(validacao([{ campo: 'nome', erro: 'obrigatório' }])) });
    const res = await request(app).post('/api/v1/pieces');
    expect(res.status).toBe(422);
    expect(wardrobePapi.criarPeca).toHaveBeenCalledWith(7, {});
  });

  it('404 FOTO_INVALIDA da Wardrobe PAPI: chega à app igual', async () => {
    const erro = new ErroApi(404, 'FOTO_INVALIDA', 'A foto não existe ou não é do utilizador');
    const { app } = montar({ criarPeca: falha(erro) });
    const res = await request(app).post('/api/v1/pieces').send(NOVA);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ codigo: 'FOTO_INVALIDA', mensagem: 'A foto não existe ou não é do utilizador' });
  });

  it('JSON inválido: 400 sem chamar a Wardrobe PAPI', async () => {
    const { app, wardrobePapi } = montar();
    const res = await request(app).post('/api/v1/pieces').set('Content-Type', 'application/json').send('{nome:');
    expect(res.status).toBe(400);
    expect(wardrobePapi.criarPeca).not.toHaveBeenCalled();
  });
});

describe('WDB-03 GET /api/v1/pieces/{idPeca}', () => {
  it('200: a Peca, com os usos', async () => {
    const { app, wardrobePapi } = montar();
    const res = await request(app).get('/api/v1/pieces/42');
    expect(res.status).toBe(200);
    expect(res.body).toEqual(PECA);
    expect(wardrobePapi.obterPeca).toHaveBeenCalledWith(7, 42);
  });

  it('404 da Wardrobe PAPI (de outra pessoa ou eliminada): 404 NAO_ENCONTRADO (NFR-05)', async () => {
    const { app } = montar({ obterPeca: falha(naoEncontrado()) });
    const res = await request(app).get('/api/v1/pieces/99');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ codigo: 'NAO_ENCONTRADO', mensagem: 'Recurso não encontrado.' });
  });

  it.each(['abc', '0', '-1', '1.5', '01', '99999999999999999'])(
    'idPeca "%s" não é um inteiro positivo: 404 sem chamar a Wardrobe PAPI',
    async (id) => {
      const { app, wardrobePapi } = montar();
      const res = await request(app).get(`/api/v1/pieces/${id}`);
      expect(res.status).toBe(404);
      expect(res.body.codigo).toBe('NAO_ENCONTRADO');
      expect(wardrobePapi.obterPeca).not.toHaveBeenCalled();
    },
  );
});

describe('WDB-04 PATCH /api/v1/pieces/{idPeca}', () => {
  it('200: envia só os campos recebidos e devolve a Peca alterada', async () => {
    const { app, wardrobePapi } = montar();
    const res = await request(app).patch('/api/v1/pieces/42').send({ nome: 'Casaco de chuva' });
    expect(res.status).toBe(200);
    expect(res.body.nome).toBe('Casaco de chuva');
    expect(wardrobePapi.alterarPeca).toHaveBeenCalledWith(7, 42, { nome: 'Casaco de chuva' });
  });

  it('422 da Wardrobe PAPI: chega à app com os campos', async () => {
    const erro = validacao([{ campo: 'nome', erro: 'máximo 45 caracteres' }]);
    const { app } = montar({ alterarPeca: falha(erro) });
    const res = await request(app).patch('/api/v1/pieces/42').send({ nome: 'x'.repeat(46) });
    expect(res.status).toBe(422);
    expect(res.body.campos).toEqual([{ campo: 'nome', erro: 'máximo 45 caracteres' }]);
  });

  it('idPeca inválido: 404 sem chamar a Wardrobe PAPI', async () => {
    const { app, wardrobePapi } = montar();
    const res = await request(app).patch('/api/v1/pieces/abc').send({ nome: 'x' });
    expect(res.status).toBe(404);
    expect(wardrobePapi.alterarPeca).not.toHaveBeenCalled();
  });
});

describe('WDB-06 DELETE /api/v1/pieces/{idPeca}', () => {
  it('204 sem corpo', async () => {
    const { app, wardrobePapi } = montar();
    const res = await request(app).delete('/api/v1/pieces/42');
    expect(res.status).toBe(204);
    expect(res.text).toBe('');
    expect(wardrobePapi.eliminarPeca).toHaveBeenCalledWith(7, 42);
  });

  it('404 da Wardrobe PAPI: 404', async () => {
    const { app } = montar({ eliminarPeca: falha(naoEncontrado()) });
    expect((await request(app).delete('/api/v1/pieces/42')).status).toBe(404);
  });
});

describe('WDB-05 PUT /api/v1/pieces/{idPeca}/favourite', () => {
  it('200: { favorita }', async () => {
    const { app, wardrobePapi } = montar();
    const res = await request(app).put('/api/v1/pieces/42/favourite').send({ favorita: true });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ favorita: true });
    expect(wardrobePapi.marcarPecaFavorita).toHaveBeenCalledWith(7, 42, { favorita: true });
  });

  it('404 da Wardrobe PAPI: 404', async () => {
    const { app } = montar({ marcarPecaFavorita: falha(naoEncontrado()) });
    expect((await request(app).put('/api/v1/pieces/42/favourite').send({ favorita: true })).status).toBe(404);
  });

  it('idPeca inválido: 404 sem chamar a Wardrobe PAPI', async () => {
    const { app, wardrobePapi } = montar();
    expect((await request(app).put('/api/v1/pieces/0/favourite').send({ favorita: true })).status).toBe(404);
    expect(wardrobePapi.marcarPecaFavorita).not.toHaveBeenCalled();
  });
});

describe('ADD-01 POST /api/v1/photos', () => {
  const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32, 1)]);

  it('201: o multipart segue sem ser aberto (bytes e Content-Type com o boundary) em nome do utilizador do token', async () => {
    const { app, wardrobePapi } = montar();
    const res = await request(app).post('/api/v1/photos').attach('ficheiro', JPEG, 'foto.jpg');

    expect(res.status).toBe(201);
    expect(res.body).toEqual({ foto: 'pecas/7/abc.jpg', url: 'https://storage/assinado' });
    const [idUtilizador, { dados, tipo }] = wardrobePapi.enviarFoto.mock.calls[0];
    expect(idUtilizador).toBe(7);
    expect(tipo).toMatch(/^multipart\/form-data; boundary=/);
    // Os bytes são o multipart inteiro, com a imagem lá dentro
    expect(dados.includes(JPEG)).toBe(true);
    expect(dados.toString()).toContain('name="ficheiro"; filename="foto.jpg"');
  });

  it('413 FICHEIRO_GRANDE logo na EAPI acima de 5 MB (+ folga do multipart), sem chamar a PAPI', async () => {
    const { app, wardrobePapi } = montar();
    const res = await request(app)
      .post('/api/v1/photos')
      .attach('ficheiro', Buffer.concat([JPEG, Buffer.alloc(5 * 1024 * 1024 + 70 * 1024)]), 'grande.jpg');
    expect(res.status).toBe(413);
    expect(res.body).toEqual({ codigo: 'FICHEIRO_GRANDE', mensagem: 'Ficheiro maior que 5 MB' });
    expect(wardrobePapi.enviarFoto).not.toHaveBeenCalled();
  });

  it.each([
    ['JSON', (pedido) => pedido.send({ ficheiro: 'abc' })],
    ['sem corpo', (pedido) => pedido],
    ['multipart vazio', (pedido) => pedido.set('Content-Type', 'multipart/form-data; boundary=x').send('')],
  ])('415 FORMATO_INVALIDO sem multipart (%s), sem chamar a PAPI', async (_, preparar) => {
    const { app, wardrobePapi } = montar();
    const res = await preparar(request(app).post('/api/v1/photos'));
    expect(res.status).toBe(415);
    expect(res.body).toEqual({ codigo: 'FORMATO_INVALIDO', mensagem: 'Formato não suportado' });
    expect(wardrobePapi.enviarFoto).not.toHaveBeenCalled();
  });

  it('415 da Wardrobe PAPI (não é imagem) e 503 chegam à app no formato Erro', async () => {
    const naoImagem = await request(montar({ enviarFoto: falha(formatoInvalido()) }).app)
      .post('/api/v1/photos')
      .attach('ficheiro', Buffer.from('isto é texto'), 'nota.txt');
    expect(naoImagem.status).toBe(415);
    expect(naoImagem.body.codigo).toBe('FORMATO_INVALIDO');

    const emBaixo = await request(montar({ enviarFoto: falha(servicoIndisponivel()) }).app)
      .post('/api/v1/photos')
      .attach('ficheiro', JPEG, 'foto.jpg');
    expect(emBaixo.status).toBe(503);
  });

  it('corpo que não se consegue ler (Content-Encoding desconhecido): 415, sem chamar a PAPI', async () => {
    const { app, wardrobePapi } = montar();
    const res = await request(app)
      .post('/api/v1/photos')
      .set('Content-Type', 'multipart/form-data; boundary=x')
      .set('Content-Encoding', 'inventado')
      .send('--x--');
    expect(res.status).toBe(415);
    expect(res.body.codigo).toBe('FORMATO_INVALIDO');
    expect(wardrobePapi.enviarFoto).not.toHaveBeenCalled();
  });
});

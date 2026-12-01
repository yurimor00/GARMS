// Testes das peças na Wardrobe PAPI (passos 5 a 7 do SCRUM-121): regras e rotas, com uma Wardrobe SAPI
// e um RabbitMQ falsos. O pedido real à Wardrobe SAPI e ao RabbitMQ fica nos testes de API (tests/api).
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { criarLogger, servicoIndisponivel } from '@garms/common';
import { criarApp } from '../src/app.js';

const logger = criarLogger({ servico: 'wardrobe-papi', nivel: 'silent' });
const CHAVE = 'chave-de-teste';

// PecaRegisto como a Wardrobe SAPI a devolve (com os campos internos)
const PECA_SAPI = {
  idPeca: 42,
  nome: 'Casaco impermeável',
  categoria: { idCategoria: 3, nome: 'Casacos' },
  estacao: ['outono', 'inverno'],
  corNome: 'azul-marinho',
  corCodigo: '#1E3A8A',
  favorita: false,
  miniaturaUrl: null,
  fotoUrl: 'https://fotos.invalid/pecas/7/42.jpg',
  estadoFoto: 'pendente',
  etiquetasMeteo: [{ idEtiquetaMeteorologica: 6, codigo: 'impermeavel', nomeApresentado: 'Impermeável', grupo: 'condicao' }],
  dataCriado: '2026-11-02T18:20:00.000Z',
  usos: 5,
  idUtilizador: 7,
  foto: 'pecas/7/42.jpg',
  eliminadaData: null,
};

// A mesma peça no contrato da PAPI (sem idUtilizador, foto e eliminadaData)
const { idUtilizador: _i, foto: _f, eliminadaData: _e, ...PECA } = PECA_SAPI;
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

/** App com uma Wardrobe SAPI falsa (cada método pode ser trocado) e um RabbitMQ falso. */
function montar(sapi = {}) {
  const wardrobeSapi = {
    contadores: vi.fn(),
    listarPecas: vi.fn(async () => ({ itens: [{ ...RESUMO, outroCampo: 'x' }], total: 31 })),
    obterPeca: vi.fn(async () => PECA_SAPI),
    criarPeca: vi.fn(async () => PECA_SAPI),
    alterarPeca: vi.fn(async () => PECA_SAPI),
    ...sapi,
  };
  const eventos = { publicarSemFalhar: vi.fn(async () => ({ eventId: 'e1' })) };
  const app = criarApp({ logger, chaveInterna: CHAVE, wardrobeSapi, eventos });
  const pedir = (metodo, caminho, idUtilizador = '7') =>
    request(app)[metodo](`/api/v1${caminho}`).set('X-Internal-Api-Key', CHAVE).set('X-User-Id', idUtilizador);
  return { wardrobeSapi, eventos, pedir };
}

describe('GET /pieces (WDB-01)', () => {
  it('200 com { items } no formato PecaResumo e o total em X-Total-Count', async () => {
    const { pedir, wardrobeSapi } = montar();
    const res = await pedir('get', '/pieces?favorita=true&page=2&size=10');
    expect(res.status).toBe(200);
    expect(res.headers['x-total-count']).toBe('31');
    expect(res.body).toEqual({ items: [RESUMO] }); // campos fora do contrato não saem
    expect(wardrobeSapi.listarPecas).toHaveBeenCalledWith(7, { favorita: true, page: 2, size: 10 });
  });

  it('o utilizador é sempre o do X-User-Id, mesmo que o pedido traga outro na consulta', async () => {
    const { pedir, wardrobeSapi } = montar();
    await pedir('get', '/pieces?idUtilizador=8', '7');
    expect(wardrobeSapi.listarPecas).toHaveBeenCalledWith(7, { page: 1, size: 24 });
  });

  it('422 com filtros inválidos, sem chegar à Wardrobe SAPI', async () => {
    const { pedir, wardrobeSapi } = montar();
    const res = await pedir('get', '/pieces?estacao=monção');
    expect(res.status).toBe(422);
    expect(res.body.campos.map((c) => c.campo)).toEqual(['estacao']);
    expect(wardrobeSapi.listarPecas).not.toHaveBeenCalled();
  });

  it('503 se a Wardrobe SAPI falhar', async () => {
    const res = await montar({
      listarPecas: vi.fn(async () => {
        throw servicoIndisponivel();
      }),
    }).pedir('get', '/pieces');
    expect(res.status).toBe(503);
  });
});

describe('GET /pieces/{idPeca} (WDB-03)', () => {
  it('200 com a Peca do contrato, sem os campos internos da SAPI', async () => {
    const { pedir, wardrobeSapi } = montar();
    const res = await pedir('get', '/pieces/42');
    expect(res.status).toBe(200);
    expect(res.body).toEqual(PECA);
    expect(res.body).not.toHaveProperty('idUtilizador');
    expect(res.body).not.toHaveProperty('foto');
    expect(res.body).not.toHaveProperty('eliminadaData');
    expect(wardrobeSapi.obterPeca).toHaveBeenCalledWith(7, 42);
  });

  it('404 NAO_ENCONTRADO se a peça for de outra pessoa ou não existir (NFR-05)', async () => {
    const res = await montar({ obterPeca: vi.fn(async () => null) }).pedir('get', '/pieces/42');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ codigo: 'NAO_ENCONTRADO', mensagem: 'Recurso não encontrado.' });
  });

  it('404 se a peça estiver eliminada (para o utilizador já não existe)', async () => {
    const res = await montar({
      obterPeca: vi.fn(async () => ({ ...PECA_SAPI, eliminadaData: '2026-11-18T12:00:00.000Z' })),
    }).pedir('get', '/pieces/42');
    expect(res.status).toBe(404);
    expect(res.body.codigo).toBe('NAO_ENCONTRADO');
  });

  it('422 com idPeca inválido, sem chegar à Wardrobe SAPI', async () => {
    const { pedir, wardrobeSapi } = montar();
    const res = await pedir('get', '/pieces/abc');
    expect(res.status).toBe(422);
    expect(res.body.campos).toEqual([{ campo: 'idPeca', erro: 'tem de ser um inteiro maior ou igual a 1' }]);
    expect(wardrobeSapi.obterPeca).not.toHaveBeenCalled();
  });
});

const DADOS_CRIAR = {
  foto: 'pecas/7/2b1f0c.jpg',
  nome: 'Casaco impermeável',
  idCategoria: 3,
  estacao: ['outono', 'inverno'],
  corNome: 'azul-marinho',
  corCodigo: '#1E3A8A',
  etiquetasMeteo: [6],
};

// data do wardrobe.piece.changed para a PECA_SAPI
const PECA_NO_EVENTO = { idPeca: 42, idCategoria: 3, estacao: ['outono', 'inverno'], corNome: 'azul-marinho', etiquetasMeteo: [6], favorita: false };

describe('POST /pieces (ADD-02)', () => {
  it('201 com a Peca; grava com o dono do X-User-Id e publica wardrobe.piece.changed (criada)', async () => {
    const { pedir, wardrobeSapi, eventos } = montar();
    const res = await pedir('post', '/pieces', '7').send({ ...DADOS_CRIAR, idUtilizador: 8 });

    expect(res.status).toBe(201);
    expect(res.body).toEqual(PECA);
    // O idUtilizador do corpo é ignorado: o dono vem sempre do X-User-Id
    expect(wardrobeSapi.criarPeca).toHaveBeenCalledWith(7, DADOS_CRIAR);
    expect(eventos.publicarSemFalhar).toHaveBeenCalledWith('wardrobe.piece.changed', {
      idUtilizador: 7,
      data: { acao: 'criada', peca: PECA_NO_EVENTO },
    });
  });

  it('se o evento não for publicado, a peça fica gravada e a resposta é 201 na mesma (decisão 2)', async () => {
    const { pedir, eventos } = montar();
    eventos.publicarSemFalhar.mockResolvedValue(null);
    const res = await pedir('post', '/pieces').send(DADOS_CRIAR);
    expect(res.status).toBe(201);
  });

  it('422 com campos inválidos, sem chegar à Wardrobe SAPI nem publicar nada', async () => {
    const { pedir, wardrobeSapi, eventos } = montar();
    const res = await pedir('post', '/pieces').send({ ...DADOS_CRIAR, nome: '', corCodigo: 'azul' });
    expect(res.status).toBe(422);
    expect(res.body.campos.map((c) => c.campo)).toEqual(['nome', 'corCodigo']);
    expect(wardrobeSapi.criarPeca).not.toHaveBeenCalled();
    expect(eventos.publicarSemFalhar).not.toHaveBeenCalled();
  });

  it('404 FOTO_INVALIDA e 422 de categoria inexistente vindos da SAPI passam para fora, sem evento', async () => {
    const { ErroApi, validacao } = await import('@garms/common');
    for (const erro of [
      new ErroApi(404, 'FOTO_INVALIDA', 'Foto inexistente ou de outro utilizador'),
      validacao([{ campo: 'idCategoria', erro: 'categoria inexistente' }]),
    ]) {
      const { pedir, eventos } = montar({
        criarPeca: vi.fn(async () => {
          throw erro;
        }),
      });
      const res = await pedir('post', '/pieces').send(DADOS_CRIAR);
      expect(res.status).toBe(erro.estado);
      expect(res.body.codigo).toBe(erro.codigo);
      expect(eventos.publicarSemFalhar).not.toHaveBeenCalled();
    }
  });
});

const ELIMINADA = { ...PECA_SAPI, eliminadaData: '2026-11-18T12:00:00.000Z' };

// Para as três rotas que alteram uma peça: o que acontece com uma peça que não é ativa
describe.each([
  ['PATCH /pieces/{idPeca}', 'patch', '/pieces/42', { nome: 'Novo' }],
  ['DELETE /pieces/{idPeca}', 'delete', '/pieces/42', undefined],
  ['PUT /pieces/{idPeca}/favourite', 'put', '/pieces/42/favourite', { favorita: true }],
])('%s: posse e peças eliminadas', (_nome, metodo, caminho, corpo) => {
  it.each([
    ['de outra pessoa ou inexistente', null],
    ['eliminada', ELIMINADA],
  ])('peça %s: 404, sem alterar nem publicar', async (_caso, peca) => {
    const { pedir, wardrobeSapi, eventos } = montar({ obterPeca: vi.fn(async () => peca) });
    const res = await pedir(metodo, caminho).send(corpo);
    expect(res.status).toBe(404);
    expect(res.body.codigo).toBe('NAO_ENCONTRADO');
    expect(wardrobeSapi.alterarPeca).not.toHaveBeenCalled();
    expect(eventos.publicarSemFalhar).not.toHaveBeenCalled();
  });

  it('apagada entre a leitura e a alteração (a SAPI responde 404): 404, sem publicar', async () => {
    const { pedir, eventos } = montar({ alterarPeca: vi.fn(async () => null) });
    const res = await pedir(metodo, caminho).send(corpo);
    expect(res.status).toBe(404);
    expect(eventos.publicarSemFalhar).not.toHaveBeenCalled();
  });

  it('422 com idPeca inválido, sem chegar à Wardrobe SAPI', async () => {
    const { pedir, wardrobeSapi } = montar();
    const res = await pedir(metodo, caminho.replace('42', 'abc')).send(corpo);
    expect(res.status).toBe(422);
    expect(res.body.campos[0].campo).toBe('idPeca');
    expect(wardrobeSapi.obterPeca).not.toHaveBeenCalled();
  });
});

describe('PATCH /pieces/{idPeca} (WDB-04)', () => {
  it('200 com a Peca; envia só as alterações e publica wardrobe.piece.changed (alterada)', async () => {
    const alterada = { ...PECA_SAPI, nome: 'Casaco de chuva' };
    const { pedir, wardrobeSapi, eventos } = montar({ alterarPeca: vi.fn(async () => alterada) });
    const res = await pedir('patch', '/pieces/42').send({ nome: ' Casaco de chuva ', favorita: true, eliminadaData: null });

    expect(res.status).toBe(200);
    expect(res.body.nome).toBe('Casaco de chuva');
    expect(res.body).not.toHaveProperty('eliminadaData');
    // favorita e eliminadaData têm rotas próprias: não passam pelo PATCH
    expect(wardrobeSapi.alterarPeca).toHaveBeenCalledWith(7, 42, { nome: 'Casaco de chuva' });
    expect(eventos.publicarSemFalhar).toHaveBeenCalledWith('wardrobe.piece.changed', {
      idUtilizador: 7,
      data: { acao: 'alterada', peca: PECA_NO_EVENTO },
    });
  });

  it('422 com corpo sem campos do contrato (ex.: só favorita), sem chegar à SAPI', async () => {
    const { pedir, wardrobeSapi } = montar();
    const res = await pedir('patch', '/pieces/42').send({ favorita: true });
    expect(res.status).toBe(422);
    expect(res.body.campos).toEqual([{ campo: 'corpo', erro: 'enviar pelo menos um campo para alterar' }]);
    expect(wardrobeSapi.obterPeca).not.toHaveBeenCalled();
  });

  it('422 de categoria inexistente vindo da SAPI passa para fora, sem evento', async () => {
    const { validacao } = await import('@garms/common');
    const { pedir, eventos } = montar({
      alterarPeca: vi.fn(async () => {
        throw validacao([{ campo: 'idCategoria', erro: 'categoria inexistente' }]);
      }),
    });
    const res = await pedir('patch', '/pieces/42').send({ idCategoria: 99 });
    expect(res.status).toBe(422);
    expect(res.body.campos).toEqual([{ campo: 'idCategoria', erro: 'categoria inexistente' }]);
    expect(eventos.publicarSemFalhar).not.toHaveBeenCalled();
  });
});

describe('DELETE /pieces/{idPeca} (WDB-06)', () => {
  it('204 sem corpo; põe a eliminadaData (agora) e publica wardrobe.piece.changed (eliminada)', async () => {
    const { pedir, wardrobeSapi, eventos } = montar({ alterarPeca: vi.fn(async () => ELIMINADA) });
    const antes = Date.now();
    const res = await pedir('delete', '/pieces/42');

    expect(res.status).toBe(204);
    expect(res.text).toBe('');
    const [idUtilizador, idPeca, alteracoes] = wardrobeSapi.alterarPeca.mock.calls[0];
    expect([idUtilizador, idPeca, Object.keys(alteracoes)]).toEqual([7, 42, ['eliminadaData']]);
    expect(Date.parse(alteracoes.eliminadaData)).toBeGreaterThanOrEqual(antes - 1000);
    expect(eventos.publicarSemFalhar).toHaveBeenCalledWith('wardrobe.piece.changed', {
      idUtilizador: 7,
      data: { acao: 'eliminada', peca: PECA_NO_EVENTO },
    });
  });
});

describe('PUT /pieces/{idPeca}/favourite (WDB-05)', () => {
  it('200 com { favorita }; publica wardrobe.favourite.changed { tipo, id, favorito }', async () => {
    const { pedir, wardrobeSapi, eventos } = montar({ alterarPeca: vi.fn(async () => ({ ...PECA_SAPI, favorita: true })) });
    const res = await pedir('put', '/pieces/42/favourite').send({ favorita: true });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ favorita: true });
    expect(wardrobeSapi.alterarPeca).toHaveBeenCalledWith(7, 42, { favorita: true });
    expect(eventos.publicarSemFalhar).toHaveBeenCalledWith('wardrobe.favourite.changed', {
      idUtilizador: 7,
      data: { tipo: 'peca', id: 42, favorito: true },
    });
  });

  it.each([{}, { favorita: 'sim' }, { favorita: null }])('422 com corpo %j', async (corpo) => {
    const { pedir, wardrobeSapi } = montar();
    const res = await pedir('put', '/pieces/42/favourite').send(corpo);
    expect(res.status).toBe(422);
    expect(res.body.campos).toEqual([{ campo: 'favorita', erro: 'tem de ser true ou false' }]);
    expect(wardrobeSapi.obterPeca).not.toHaveBeenCalled();
  });
});

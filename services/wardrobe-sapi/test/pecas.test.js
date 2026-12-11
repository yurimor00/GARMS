// Testes das peças (passos 3 a 6 do SCRUM-119): repositório com um pool do MySQL falso e rotas com um
// repositório falso. Os testes contra o MySQL real ficam nos testes de API (tests/api).
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { SQL_CONTA_PARTILHADA, SQL_ELIMINACAO_PENDENTE } from '../src/contaAtivaTransacao.js';
import { criarLogger, validacao } from '@garms/common';
import { criarApp } from '../src/app.js';
import { criarFotosSemArmazenamento } from '../src/fotos.js';
import { criarRepositorioPecas } from '../src/pecas.js';
import { criarFotosFalsas } from './ajuda/fotosFalsas.js';

const logger = criarLogger({ servico: 'wardrobe-sapi', nivel: 'silent' });
const CHAVE = 'chave-de-teste';

// Linha como o mysql2 a devolve (SET como texto, TINYINT como número)
const LINHA_CASACO = {
  idPeca: 42,
  nome: 'Casaco impermeável',
  idCategoria: 3,
  nomeCategoria: 'Casacos',
  estacao: 'outono,inverno',
  corNome: 'azul-marinho',
  corCodigo: '#1E3A8A',
  favorita: 1,
  foto: 'pecas/7/42.jpg',
  estadoFoto: 'pendente',
};

// A mesma peça depois de lida pelo repositório
const CASACO = {
  idPeca: 42,
  nome: 'Casaco impermeável',
  categoria: { idCategoria: 3, nome: 'Casacos' },
  estacao: ['outono', 'inverno'],
  corNome: 'azul-marinho',
  corCodigo: '#1E3A8A',
  favorita: true,
  foto: 'pecas/7/42.jpg',
  estadoFoto: 'pendente',
};

/** Pool falso para listar: a primeira consulta devolve as linhas, a de COUNT devolve o total. */
function poolListar(linhas, total = linhas.length) {
  return {
    execute: vi.fn(async (sql) => (sql.includes('COUNT(*)') ? [[{ total }]] : [linhas])),
  };
}

const FILTROS_BASE = { idUtilizador: 7, page: 1, size: 24 };

describe('Wardrobe SAPI: repositório das peças, listar (WDB-01)', () => {
  it('só peças do utilizador e não eliminadas, mais recentes primeiro, com a paginação', async () => {
    const pool = poolListar([LINHA_CASACO], 31);
    const resultado = await criarRepositorioPecas(pool).listar({ ...FILTROS_BASE, page: 2, size: 10 });

    expect(resultado).toEqual({ itens: [CASACO], total: 31 });

    const [sqlLista, paramsLista] = pool.execute.mock.calls.find(([sql]) => !sql.includes('COUNT(*)'));
    expect(sqlLista).toMatch(/WHERE p\.idUtilizador = \? AND p\.eliminadaData IS NULL ORDER BY/);
    expect(sqlLista).toMatch(/ORDER BY p\.dataCriado DESC, p\.idPeca DESC LIMIT \? OFFSET \?$/);
    expect(sqlLista).not.toMatch(/SELECT \*/);
    // página 2 de 10: salta 10; LIMIT/OFFSET vão como texto (ver o comentário em pecas.js)
    expect(paramsLista).toEqual([7, '10', '10']);

    const [sqlTotal, paramsTotal] = pool.execute.mock.calls.find(([sql]) => sql.includes('COUNT(*)'));
    expect(sqlTotal).toMatch(/WHERE p\.idUtilizador = \? AND p\.eliminadaData IS NULL$/);
    expect(paramsTotal).toEqual([7]);
  });

  it('cada filtro acrescenta uma condição parametrizada (o valor nunca entra no SQL)', async () => {
    const pool = poolListar([]);
    await criarRepositorioPecas(pool).listar({
      ...FILTROS_BASE,
      ids: [12, 18],
      q: 'casaco',
      idCategoria: 3,
      estacao: 'outono',
      corNome: 'azul',
      favorita: false,
    });

    const [sql, params] = pool.execute.mock.calls.find(([s]) => s.includes('COUNT(*)'));
    expect(sql).toContain('p.idPeca IN (?, ?)');
    expect(sql).toContain('p.nome LIKE ?');
    expect(sql).toContain('p.idCategoria = ?');
    expect(sql).toContain('FIND_IN_SET(?, p.estacao) > 0');
    expect(sql).toContain('p.corNome = ?');
    expect(sql).toContain('p.favorita = ?');
    expect(sql).not.toMatch(/casaco|outono|azul/);
    expect(params).toEqual([7, 12, 18, '%casaco%', 3, 'outono', 'azul', 0]);
  });

  it('a pesquisa procura %, _ e \\ tal como estão (não como curingas do LIKE)', async () => {
    const pool = poolListar([]);
    await criarRepositorioPecas(pool).listar({ ...FILTROS_BASE, q: '100%_a\\b' });
    const [, params] = pool.execute.mock.calls[0];
    expect(params[1]).toBe('%100\\%\\_a\\\\b%');
  });

  it('estacao vazia ou já em lista também é lida; favorita 0 é false', async () => {
    const pool = poolListar([
      { ...LINHA_CASACO, estacao: '', favorita: 0 },
      { ...LINHA_CASACO, estacao: new Set(['verao']) },
      { ...LINHA_CASACO, estacao: ['primavera'] },
    ]);
    const { itens } = await criarRepositorioPecas(pool).listar(FILTROS_BASE);
    expect(itens.map((p) => p.estacao)).toEqual([[], ['verao'], ['primavera']]);
    expect(itens[0].favorita).toBe(false);
  });
});

describe('GET /pieces (WDB-01)', () => {
  function montar(repo = {}, fotos = criarFotosFalsas()) {
    const pecas = { listar: vi.fn(async () => ({ itens: [CASACO], total: 31 })), ...repo };
    const app = criarApp({ logger, chaveInterna: CHAVE, pecas, fotos });
    const pedir = (caminho) => request(app).get(`/api/v1${caminho}`).set('X-Internal-Api-Key', CHAVE);
    return { pecas, fotos, pedir };
  }

  it('200 com { items } no formato PecaResumo e o total em X-Total-Count', async () => {
    const { pedir, pecas } = montar();
    const res = await pedir('/pieces?idUtilizador=7&page=2&size=10&favorita=true');

    expect(res.status).toBe(200);
    expect(res.headers['x-total-count']).toBe('31');
    expect(res.body).toEqual({
      items: [
        {
          idPeca: 42,
          nome: 'Casaco impermeável',
          categoria: { idCategoria: 3, nome: 'Casacos' },
          estacao: ['outono', 'inverno'],
          corNome: 'azul-marinho',
          corCodigo: '#1E3A8A',
          favorita: true,
          miniaturaUrl: null,
        },
      ],
    });
    expect(pecas.listar).toHaveBeenCalledWith({ idUtilizador: 7, favorita: true, page: 2, size: 10 });
  });

  it('miniaturaUrl só nas peças processadas, com a página inteira assinada num só pedido (NFR-03)', async () => {
    const processada = (idPeca) => ({ ...CASACO, idPeca, foto: `pecas/7/${idPeca}.jpg`, estadoFoto: 'processada' });
    const itens = [processada(1), CASACO, processada(2)];
    const { pedir, fotos } = montar({ listar: vi.fn(async () => ({ itens, total: 3 })) });
    const res = await pedir('/pieces?idUtilizador=7');

    expect(res.body.items.map((p) => p.miniaturaUrl)).toEqual([
      'https://fotos.test/pecas/7/1_thumb.webp',
      null, // estadoFoto pendente: ainda sem miniatura
      'https://fotos.test/pecas/7/2_thumb.webp',
    ]);
    expect(fotos.assinar).toHaveBeenCalledTimes(1);
    expect(fotos.assinar).toHaveBeenCalledWith(['pecas/7/1_thumb.webp', 'pecas/7/2_thumb.webp']);
  });

  it('miniatura que o Supabase não assinou (ficheiro em falta): miniaturaUrl null', async () => {
    const fotos = criarFotosFalsas({ assinar: vi.fn(async (caminhos) => new Map(caminhos.map((c) => [c, null]))) });
    const itens = [{ ...CASACO, estadoFoto: 'processada' }];
    const res = await montar({ listar: vi.fn(async () => ({ itens, total: 1 })) }, fotos).pedir('/pieces?idUtilizador=7');
    expect(res.status).toBe(200);
    expect(res.body.items[0].miniaturaUrl).toBeNull();
  });

  it('o caminho no bucket e o estadoFoto não saem na resposta', async () => {
    const res = await montar().pedir('/pieces?idUtilizador=7');
    expect(res.body.items[0]).not.toHaveProperty('foto');
    expect(res.body.items[0]).not.toHaveProperty('estadoFoto');
  });

  it('lista vazia: 200 com items [] e X-Total-Count 0', async () => {
    const res = await montar({ listar: vi.fn(async () => ({ itens: [], total: 0 })) }).pedir('/pieces?idUtilizador=7');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ items: [] });
    expect(res.headers['x-total-count']).toBe('0');
  });

  it('422 VALIDACAO sem idUtilizador ou com filtros inválidos, sem chegar à BD', async () => {
    const { pedir, pecas } = montar();
    const res = await pedir('/pieces?estacao=monção');
    expect(res.status).toBe(422);
    expect(res.body.codigo).toBe('VALIDACAO');
    expect(res.body.campos.map((c) => c.campo)).toEqual(['idUtilizador', 'estacao']);
    expect(pecas.listar).not.toHaveBeenCalled();
  });
});

// Detalhe como o repositório o devolve (PecaRegisto ainda sem os URLs)
const CASACO_DETALHE = {
  ...CASACO,
  idUtilizador: 7,
  etiquetasMeteo: [{ idEtiquetaMeteorologica: 6, codigo: 'impermeavel', nomeApresentado: 'Impermeável', grupo: 'condicao' }],
  dataCriado: new Date('2026-11-02T18:20:00Z'),
  eliminadaData: null,
  usos: 5,
};

describe('Wardrobe SAPI: repositório das peças, obter (WDB-03)', () => {
  /** Pool falso para obter: a consulta da Peca devolve `linhas`, a das etiquetas devolve `etiquetas`. */
  function poolObter(linhas, etiquetas = CASACO_DETALHE.etiquetasMeteo) {
    return {
      execute: vi.fn(async (sql) => (sql.includes('FROM PecaEtiquetaMeteorologica') ? [etiquetas] : [linhas])),
    };
  }

  const LINHA_DETALHE = {
    ...LINHA_CASACO,
    idUtilizador: 7,
    dataCriado: new Date('2026-11-02T18:20:00Z'),
    eliminadaData: null,
    usos: 5,
  };

  it('devolve a peça com etiquetas, datas e usos; posse no WHERE', async () => {
    const pool = poolObter([LINHA_DETALHE]);
    expect(await criarRepositorioPecas(pool).obter(7, 42)).toEqual(CASACO_DETALHE);

    const [sqlPeca, paramsPeca] = pool.execute.mock.calls.find(([sql]) => sql.includes('FROM Peca p'));
    expect(sqlPeca).toMatch(/WHERE p\.idPeca = \? AND p\.idUtilizador = \?$/);
    expect(sqlPeca).not.toMatch(/eliminadaData IS NULL/); // as eliminadas também se veem
    expect(sqlPeca).toContain('FROM RegistoUsoPeca');
    expect(paramsPeca).toEqual([42, 7]);

    const [sqlEtiquetas, paramsEtiquetas] = pool.execute.mock.calls.find(([sql]) => sql.includes('FROM PecaEtiquetaMeteorologica'));
    expect(sqlEtiquetas).not.toMatch(/SELECT \*/);
    expect(paramsEtiquetas).toEqual([42]);
  });

  it('peça eliminada continua a ser devolvida, com a eliminadaData', async () => {
    const eliminada = new Date('2026-11-18T12:00:00Z');
    const peca = await criarRepositorioPecas(poolObter([{ ...LINHA_DETALHE, eliminadaData: eliminada }])).obter(7, 42);
    expect(peca.eliminadaData).toEqual(eliminada);
  });

  it('null se não existir ou for de outra pessoa (mesmo havendo etiquetas)', async () => {
    expect(await criarRepositorioPecas(poolObter([])).obter(8, 42)).toBeNull();
  });
});

describe('GET /pieces/{idPeca} (WDB-03)', () => {
  function montar(obter) {
    const pecas = { obter: vi.fn(obter) };
    const app = criarApp({ logger, chaveInterna: CHAVE, pecas, fotos: criarFotosFalsas() });
    const pedir = (caminho) => request(app).get(`/api/v1${caminho}`).set('X-Internal-Api-Key', CHAVE);
    return { pecas, pedir };
  }

  it('200 com a PecaRegisto: caminho da foto, fotoUrl e miniaturaUrl', async () => {
    const { pedir, pecas } = montar(async () => CASACO_DETALHE);
    const res = await pedir('/pieces/42?idUtilizador=7');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      idPeca: 42,
      nome: 'Casaco impermeável',
      categoria: { idCategoria: 3, nome: 'Casacos' },
      estacao: ['outono', 'inverno'],
      corNome: 'azul-marinho',
      corCodigo: '#1E3A8A',
      favorita: true,
      foto: 'pecas/7/42.jpg',
      estadoFoto: 'pendente',
      idUtilizador: 7,
      etiquetasMeteo: CASACO_DETALHE.etiquetasMeteo,
      dataCriado: '2026-11-02T18:20:00.000Z',
      eliminadaData: null,
      usos: 5,
      fotoUrl: 'https://fotos.test/pecas/7/42.jpg',
      miniaturaUrl: null,
    });
    expect(pecas.obter).toHaveBeenCalledWith(7, 42);
  });

  it('peça processada: fotoUrl e miniaturaUrl (WebP ao lado da foto)', async () => {
    const res = await montar(async () => ({ ...CASACO_DETALHE, estadoFoto: 'processada' })).pedir('/pieces/42?idUtilizador=7');
    expect(res.body).toMatchObject({
      fotoUrl: 'https://fotos.test/pecas/7/42.jpg',
      miniaturaUrl: 'https://fotos.test/pecas/7/42_thumb.webp',
    });
  });

  it('404 NAO_ENCONTRADO se a peça for de outra pessoa ou não existir (NFR-05)', async () => {
    const res = await montar(async () => null).pedir('/pieces/42?idUtilizador=8');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ codigo: 'NAO_ENCONTRADO', mensagem: 'Recurso não encontrado.' });
  });

  it('422 com idPeca ou idUtilizador inválidos, sem chegar à BD', async () => {
    const { pedir, pecas } = montar(async () => CASACO_DETALHE);
    const res = await pedir('/pieces/abc');
    expect(res.status).toBe(422);
    expect(res.body.campos.map((c) => c.campo)).toEqual(['idPeca', 'idUtilizador']);
    expect(pecas.obter).not.toHaveBeenCalled();
  });
});

const DADOS_CRIAR = {
  idUtilizador: 7,
  foto: 'pecas/7/2b1f0c.jpg',
  nome: 'Casaco impermeável',
  idCategoria: 3,
  estacao: ['outono', 'inverno'],
  corNome: 'azul-marinho',
  corCodigo: '#1E3A8A',
  etiquetasMeteo: [1, 6],
};

/** Ligação falsa: cada execute devolve a resposta seguinte da lista (ou lança, se for um Error). */
function chamadasNegocio(ligacao) {
  return ligacao.execute.mock.calls.filter(([sql]) =>
    sql !== SQL_CONTA_PARTILHADA && sql !== SQL_ELIMINACAO_PENDENTE);
}

function ligacaoFalsa(respostas) {
  const fila = [...respostas];
  return {
    beginTransaction: vi.fn(async () => {}),
    commit: vi.fn(async () => {}),
    rollback: vi.fn(async () => {}),
    release: vi.fn(),
    execute: vi.fn(async (sql) => {
      // As consultas de seguranca nao consomem as respostas dos testes de negocio.
      if (sql === SQL_CONTA_PARTILHADA) return [[{ idUtilizador: 7 }]];
      if (sql === SQL_ELIMINACAO_PENDENTE) return [[]];
      const r = fila.shift();
      if (r instanceof Error) throw r;
      return r;
    }),
  };
}

/**
 * Erro do MySQL quando uma chave estrangeira aponta para uma linha que não existe. Sem o nome da chave,
 * como o MySQL real o devolve ao garms_wardrobe_sapi (não tem permissões na tabela Utilizador).
 */
function erroReferencia() {
  return Object.assign(new Error('Cannot add or update a child row: a foreign key constraint fails'), {
    errno: 1452,
    code: 'ER_NO_REFERENCED_ROW_2',
  });
}

// Resposta do SELECT que confirma a categoria
const CATEGORIA_OK = [[{ idCategoria: 3 }]];

describe('Wardrobe SAPI: repositório das peças, criar (ADD-02)', () => {
  // Leitura de volta (obter), depois do commit
  const LINHA_CRIADA = {
    ...LINHA_CASACO,
    idUtilizador: 7,
    dataCriado: new Date('2026-11-02T18:20:00Z'),
    eliminadaData: null,
    usos: 0,
  };

  function montarPool(ligacao) {
    return {
      getConnection: vi.fn(async () => ligacao),
      execute: vi.fn(async (sql) =>
        sql.includes('FROM PecaEtiquetaMeteorologica') ? [CASACO_DETALHE.etiquetasMeteo] : [[LINHA_CRIADA]],
      ),
    };
  }

  it('confirma a categoria, grava Peca e etiquetas numa transação e devolve a peça lida da BD', async () => {
    const ligacao = ligacaoFalsa([CATEGORIA_OK, [{ insertId: 42 }], [{ affectedRows: 2 }]]);
    const pool = montarPool(ligacao);
    const peca = await criarRepositorioPecas(pool).criar(DADOS_CRIAR);

    expect(peca).toMatchObject({ idPeca: 42, idUtilizador: 7, usos: 0, etiquetasMeteo: CASACO_DETALHE.etiquetasMeteo });
    expect(ligacao.beginTransaction).toHaveBeenCalled();
    expect(ligacao.commit).toHaveBeenCalled();
    expect(ligacao.rollback).not.toHaveBeenCalled();
    expect(ligacao.release).toHaveBeenCalled();

    const [[sqlCategoria, paramsCategoria], [sqlPeca, paramsPeca], [sqlEtiquetas, paramsEtiquetas]] =
      chamadasNegocio(ligacao);
    expect(sqlCategoria).toBe('SELECT idCategoria FROM Categoria WHERE idCategoria = ?');
    expect(paramsCategoria).toEqual([3]);
    expect(sqlPeca).toBe(
      "INSERT INTO Peca (idUtilizador, idCategoria, nome, foto, estadoFoto, corNome, corCodigo, estacao) VALUES (?, ?, ?, ?, 'processada', ?, ?, ?)",
    );
    expect(paramsPeca).toEqual([7, 3, 'Casaco impermeável', 'pecas/7/2b1f0c.jpg', 'azul-marinho', '#1E3A8A', 'outono,inverno']);
    expect(sqlEtiquetas).toMatch(/VALUES \(\?, \?\), \(\?, \?\)$/);
    expect(paramsEtiquetas).toEqual([42, 1, 42, 6]);
    // A leitura de volta usa a posse, como o GET
    expect(pool.execute.mock.calls.find(([sql]) => sql.includes('FROM Peca p'))[1]).toEqual([42, 7]);
  });

  it('sem etiquetas: só a categoria e o INSERT da Peca', async () => {
    const ligacao = ligacaoFalsa([CATEGORIA_OK, [{ insertId: 43 }]]);
    await criarRepositorioPecas(montarPool(ligacao)).criar({ ...DADOS_CRIAR, etiquetasMeteo: [] });
    expect(chamadasNegocio(ligacao)).toHaveLength(2);
    expect(ligacao.commit).toHaveBeenCalled();
  });

  // Cada caso: respostas da BD por ordem (a última falha) e o 422 esperado
  it.each([
    ['categoria inexistente (SELECT vazio)', [[[]]], { campo: 'idCategoria', erro: 'categoria inexistente' }],
    ['utilizador inexistente (FK no INSERT da Peca)', [CATEGORIA_OK, erroReferencia()], { campo: 'idUtilizador', erro: 'utilizador inexistente' }],
    [
      'etiqueta inexistente (FK no INSERT das etiquetas)',
      [CATEGORIA_OK, [{ insertId: 42 }], erroReferencia()],
      { campo: 'etiquetasMeteo', erro: 'etiqueta meteorológica inexistente' },
    ],
  ])('%s: rollback e 422 no campo certo', async (_caso, respostas, campo) => {
    const ligacao = ligacaoFalsa(respostas);
    const erro = await criarRepositorioPecas(montarPool(ligacao))
      .criar(DADOS_CRIAR)
      .catch((e) => e);
    expect(erro).toMatchObject({ estado: 422, codigo: 'VALIDACAO', campos: [campo] });
    expect(ligacao.rollback).toHaveBeenCalled();
    expect(ligacao.commit).not.toHaveBeenCalled();
    expect(ligacao.release).toHaveBeenCalled();
  });

  it('outros erros da BD passam tal como vieram (500), também com rollback', async () => {
    const falha = new Error('ECONNRESET');
    for (const respostas of [[falha], [CATEGORIA_OK, falha]]) {
      const ligacao = ligacaoFalsa(respostas);
      await expect(criarRepositorioPecas(montarPool(ligacao)).criar(DADOS_CRIAR)).rejects.toBe(falha);
      expect(ligacao.rollback).toHaveBeenCalled();
      expect(ligacao.release).toHaveBeenCalled();
    }
  });
});

describe('POST /pieces (ADD-02)', () => {
  function montar(criar = async () => ({ ...CASACO_DETALHE, usos: 0 }), fotos = criarFotosFalsas()) {
    const pecas = { criar: vi.fn(criar) };
    const app = criarApp({ logger, chaveInterna: CHAVE, pecas, fotos });
    const enviar = (corpo) => request(app).post('/api/v1/pieces').set('X-Internal-Api-Key', CHAVE).send(corpo);
    return { pecas, fotos, enviar, app };
  }

  it('201 com a PecaRegisto da peça criada', async () => {
    const { enviar, pecas } = montar();
    const res = await enviar({ ...DADOS_CRIAR, foto: 'pecas/7/42.jpg' });

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      idPeca: 42,
      idUtilizador: 7,
      foto: 'pecas/7/42.jpg',
      fotoUrl: 'https://fotos.test/pecas/7/42.jpg',
      miniaturaUrl: null,
      usos: 0,
    });
    expect(pecas.criar).toHaveBeenCalledWith({ ...DADOS_CRIAR, foto: 'pecas/7/42.jpg' });
  });

  it('404 FOTO_INVALIDA se a foto for da pasta de outra pessoa, sem gravar nada', async () => {
    const { enviar, pecas } = montar();
    const res = await enviar({ ...DADOS_CRIAR, foto: 'pecas/8/2b1f0c.jpg' });
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ codigo: 'FOTO_INVALIDA', mensagem: 'Foto inexistente ou de outro utilizador' });
    expect(pecas.criar).not.toHaveBeenCalled();
  });

  it('404 FOTO_INVALIDA se a foto não existir no bucket, sem gravar nada', async () => {
    const { enviar, pecas, fotos } = montar(undefined, criarFotosFalsas({ fotoDoUtilizador: vi.fn(async () => false) }));
    const res = await enviar(DADOS_CRIAR);
    expect(res.status).toBe(404);
    expect(res.body.codigo).toBe('FOTO_INVALIDA');
    expect(fotos.fotoDoUtilizador).toHaveBeenCalledWith('pecas/7/2b1f0c.jpg', 7);
    expect(pecas.criar).not.toHaveBeenCalled();
  });

  it('503 SERVICO_INDISPONIVEL sem Supabase configurado, sem gravar nada', async () => {
    const { enviar, pecas } = montar(undefined, criarFotosSemArmazenamento());
    const res = await enviar(DADOS_CRIAR);
    expect(res.status).toBe(503);
    expect(res.body.codigo).toBe('SERVICO_INDISPONIVEL');
    expect(pecas.criar).not.toHaveBeenCalled();
  });

  it('422 com os campos inválidos, sem gravar nada', async () => {
    const { enviar, pecas } = montar();
    const res = await enviar({ ...DADOS_CRIAR, nome: '' });
    expect(res.status).toBe(422);
    expect(res.body).toEqual({
      codigo: 'VALIDACAO',
      mensagem: 'Há campos inválidos.',
      campos: [{ campo: 'nome', erro: 'texto obrigatório' }],
    });
    expect(pecas.criar).not.toHaveBeenCalled();
  });

  it('422 vindo da BD (categoria inexistente) chega no formato Erro', async () => {
    const res = await montar(async () => {
      throw validacao([{ campo: 'idCategoria', erro: 'categoria inexistente' }]);
    }).enviar(DADOS_CRIAR);
    expect(res.status).toBe(422);
    expect(res.body.campos).toEqual([{ campo: 'idCategoria', erro: 'categoria inexistente' }]);
  });

  it('400 PEDIDO_INVALIDO se o corpo não for JSON válido', async () => {
    const res = await request(montar().app)
      .post('/api/v1/pieces')
      .set('X-Internal-Api-Key', CHAVE)
      .set('Content-Type', 'application/json')
      .send('{ isto não é json');
    expect(res.status).toBe(400);
    expect(res.body.codigo).toBe('PEDIDO_INVALIDO');
  });
});

describe('Wardrobe SAPI: repositório das peças, alterar (WDB-04, 05, 06)', () => {
  const LINHA_ALTERADA = {
    ...LINHA_CASACO,
    idUtilizador: 7,
    dataCriado: new Date('2026-11-02T18:20:00Z'),
    eliminadaData: null,
    usos: 5,
  };

  function montarPool(ligacao) {
    return {
      getConnection: vi.fn(async () => ligacao),
      execute: vi.fn(async (sql) =>
        sql.includes('FROM PecaEtiquetaMeteorologica') ? [CASACO_DETALHE.etiquetasMeteo] : [[LINHA_ALTERADA]],
      ),
    };
  }

  const POSSE_OK = [[{ idPeca: 42 }]];

  it('confirma a posse (FOR UPDATE), atualiza só as colunas enviadas e devolve a peça lida da BD', async () => {
    const ligacao = ligacaoFalsa([POSSE_OK, [{ affectedRows: 1 }]]);
    const pool = montarPool(ligacao);
    const peca = await criarRepositorioPecas(pool).alterar(7, 42, { nome: 'Casaco de chuva', favorita: false });

    expect(peca).toMatchObject({ idPeca: 42, idUtilizador: 7 });
    const [[sqlPosse, paramsPosse], [sqlUpdate, paramsUpdate]] = chamadasNegocio(ligacao);
    expect(sqlPosse).toBe('SELECT idPeca FROM Peca WHERE idPeca = ? AND idUtilizador = ? FOR UPDATE');
    expect(paramsPosse).toEqual([42, 7]);
    expect(sqlUpdate).toBe('UPDATE Peca SET nome = ?, favorita = ? WHERE idPeca = ? AND idUtilizador = ?');
    expect(paramsUpdate).toEqual(['Casaco de chuva', 0, 42, 7]);
    expect(chamadasNegocio(ligacao)).toHaveLength(2); // etiquetas não enviadas: não se mexe nelas
    expect(ligacao.commit).toHaveBeenCalled();
    expect(ligacao.release).toHaveBeenCalled();
  });

  it('todas as colunas: estações como texto do SET, favorita 1/0, foto nova fica processada', async () => {
    const ligacao = ligacaoFalsa([POSSE_OK, CATEGORIA_OK, [{ affectedRows: 1 }]]);
    const eliminada = new Date('2026-11-18T12:00:00Z');
    await criarRepositorioPecas(montarPool(ligacao)).alterar(7, 42, {
      nome: 'Casaco',
      idCategoria: 3,
      estacao: ['outono', 'inverno'],
      corNome: 'preto',
      corCodigo: '#000000',
      favorita: true,
      eliminadaData: eliminada,
      foto: 'pecas/7/9a7e11.jpg',
    });
    // Mudar a categoria: primeiro confirma que existe
    expect(chamadasNegocio(ligacao)[1]).toEqual(['SELECT idCategoria FROM Categoria WHERE idCategoria = ?', [3]]);
    const [sql, params] = chamadasNegocio(ligacao)[2];
    expect(sql).toBe(
      'UPDATE Peca SET nome = ?, idCategoria = ?, corNome = ?, corCodigo = ?, eliminadaData = ?, estacao = ?, ' +
        'favorita = ?, foto = ?, estadoFoto = ? WHERE idPeca = ? AND idUtilizador = ?',
    );
    expect(params).toEqual(['Casaco', 3, 'preto', '#000000', eliminada, 'outono,inverno', 1, 'pecas/7/9a7e11.jpg', 'processada', 42, 7]);
  });

  it('WDB-06 com null: volta a pôr a peça no catálogo (eliminadaData = NULL)', async () => {
    const ligacao = ligacaoFalsa([POSSE_OK, [{ affectedRows: 1 }]]);
    await criarRepositorioPecas(montarPool(ligacao)).alterar(7, 42, { eliminadaData: null });
    expect(chamadasNegocio(ligacao)[1]).toEqual([
      'UPDATE Peca SET eliminadaData = ? WHERE idPeca = ? AND idUtilizador = ?',
      [null, 42, 7],
    ]);
  });

  it('etiquetas: apaga as anteriores e grava as novas, sem UPDATE se só mudam as etiquetas', async () => {
    const ligacao = ligacaoFalsa([POSSE_OK, [{ affectedRows: 3 }], [{ affectedRows: 2 }]]);
    await criarRepositorioPecas(montarPool(ligacao)).alterar(7, 42, { etiquetasMeteo: [2, 6] });
    const sqls = chamadasNegocio(ligacao).map(([sql]) => sql);
    expect(sqls[1]).toBe('DELETE FROM PecaEtiquetaMeteorologica WHERE idPeca = ?');
    expect(sqls[2]).toMatch(/^INSERT INTO PecaEtiquetaMeteorologica .* VALUES \(\?, \?\), \(\?, \?\)$/);
    expect(chamadasNegocio(ligacao)[2][1]).toEqual([42, 2, 42, 6]);
    expect(sqls.some((sql) => sql.startsWith('UPDATE'))).toBe(false);
  });

  it('etiquetas vazias: só apaga as anteriores', async () => {
    const ligacao = ligacaoFalsa([POSSE_OK, [{ affectedRows: 3 }]]);
    await criarRepositorioPecas(montarPool(ligacao)).alterar(7, 42, { etiquetasMeteo: [] });
    expect(chamadasNegocio(ligacao)).toHaveLength(2);
    expect(ligacao.commit).toHaveBeenCalled();
  });

  it('peça de outra pessoa (ou inexistente): null, rollback e nada alterado', async () => {
    const ligacao = ligacaoFalsa([[[]]]);
    const pool = montarPool(ligacao);
    expect(await criarRepositorioPecas(pool).alterar(8, 42, { nome: 'Roubado' })).toBeNull();
    expect(chamadasNegocio(ligacao)).toHaveLength(1);
    expect(ligacao.rollback).toHaveBeenCalled();
    expect(ligacao.commit).not.toHaveBeenCalled();
    expect(ligacao.release).toHaveBeenCalled();
    expect(pool.execute).not.toHaveBeenCalled();
  });

  it.each([
    ['categoria inexistente (SELECT vazio)', [POSSE_OK, [[]]], { idCategoria: 99 }, 'idCategoria'],
    ['categoria apagada entretanto (FK no UPDATE)', [POSSE_OK, CATEGORIA_OK, erroReferencia()], { idCategoria: 3 }, 'idCategoria'],
    ['etiqueta inexistente (FK no INSERT)', [POSSE_OK, [{ affectedRows: 1 }], erroReferencia()], { etiquetasMeteo: [99] }, 'etiquetasMeteo'],
  ])('%s: rollback e 422', async (_caso, respostas, alteracoes, campo) => {
    const ligacao = ligacaoFalsa(respostas);
    const erro = await criarRepositorioPecas(montarPool(ligacao))
      .alterar(7, 42, alteracoes)
      .catch((e) => e);
    expect(erro).toMatchObject({ estado: 422 });
    expect(erro.campos[0].campo).toBe(campo);
    expect(ligacao.rollback).toHaveBeenCalled();
    expect(ligacao.commit).not.toHaveBeenCalled();
    expect(ligacao.release).toHaveBeenCalled();
  });
});

describe('PATCH /pieces/{idPeca} (WDB-04, WDB-05, WDB-06)', () => {
  function montar(alterar = async () => CASACO_DETALHE) {
    const pecas = { alterar: vi.fn(alterar) };
    const app = criarApp({ logger, chaveInterna: CHAVE, pecas, fotos: criarFotosFalsas() });
    const enviar = (caminho, corpo) =>
      request(app).patch(`/api/v1${caminho}`).set('X-Internal-Api-Key', CHAVE).send(corpo);
    return { pecas, enviar };
  }

  it('200 com a PecaRegisto atualizada; só os campos enviados chegam ao repositório', async () => {
    const { enviar, pecas } = montar();
    const res = await enviar('/pieces/42?idUtilizador=7', { nome: 'Casaco de chuva' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ idPeca: 42, fotoUrl: 'https://fotos.test/pecas/7/42.jpg', miniaturaUrl: null });
    expect(pecas.alterar).toHaveBeenCalledWith(7, 42, { nome: 'Casaco de chuva' });
  });

  it('WDB-06: eliminar com eliminadaData', async () => {
    const eliminada = '2026-11-18T12:00:00.000Z';
    const { enviar, pecas } = montar(async () => ({ ...CASACO_DETALHE, eliminadaData: new Date(eliminada) }));
    const res = await enviar('/pieces/42?idUtilizador=7', { eliminadaData: eliminada });
    expect(res.status).toBe(200);
    expect(res.body.eliminadaData).toBe(eliminada);
    expect(pecas.alterar).toHaveBeenCalledWith(7, 42, { eliminadaData: new Date(eliminada) });
  });

  it('404 NAO_ENCONTRADO se a peça for de outra pessoa (NFR-05)', async () => {
    const res = await montar(async () => null).enviar('/pieces/42?idUtilizador=8', { favorita: true });
    expect(res.status).toBe(404);
    expect(res.body.codigo).toBe('NAO_ENCONTRADO');
  });

  it('404 FOTO_INVALIDA se a foto nova for de outra pasta, sem alterar nada', async () => {
    const { enviar, pecas } = montar();
    const res = await enviar('/pieces/42?idUtilizador=7', { foto: 'pecas/8/x.jpg' });
    expect(res.status).toBe(404);
    expect(res.body.codigo).toBe('FOTO_INVALIDA');
    expect(pecas.alterar).not.toHaveBeenCalled();
  });

  it('aceita uma foto nova da pasta do utilizador', async () => {
    const { enviar, pecas } = montar();
    const res = await enviar('/pieces/42?idUtilizador=7', { foto: 'pecas/7/9a7e11.jpg' });
    expect(res.status).toBe(200);
    expect(pecas.alterar).toHaveBeenCalledWith(7, 42, { foto: 'pecas/7/9a7e11.jpg' });
  });

  it('422 com corpo vazio ou ids inválidos, sem chegar à BD', async () => {
    const { enviar, pecas } = montar();
    const vazio = await enviar('/pieces/42?idUtilizador=7', {});
    expect(vazio.status).toBe(422);
    expect(vazio.body.campos).toEqual([{ campo: 'corpo', erro: 'enviar pelo menos um campo para alterar' }]);
    const semDono = await enviar('/pieces/42', { nome: 'x' });
    expect(semDono.status).toBe(422);
    expect(semDono.body.campos).toEqual([{ campo: 'idUtilizador', erro: 'tem de ser um inteiro maior ou igual a 1' }]);
    expect(pecas.alterar).not.toHaveBeenCalled();
  });
});

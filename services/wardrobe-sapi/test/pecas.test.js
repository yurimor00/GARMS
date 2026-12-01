// Testes das peças (passos 3 a 6 do SCRUM-119): repositório com um pool do MySQL falso e rotas com um
// repositório falso. Os testes contra o MySQL real ficam nos testes de API (tests/api).
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { criarLogger } from '@garms/common';
import { criarApp } from '../src/app.js';
import { criarFotosProvisorias } from '../src/fotos.js';
import { criarRepositorioPecas } from '../src/pecas.js';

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

describe('Wardrobe SAPI: fotos provisórias (até ao SCRUM-120)', () => {
  it('urlFoto devolve um link no domínio reservado .invalid, com o caminho codificado', async () => {
    const fotos = criarFotosProvisorias();
    expect(await fotos.urlFoto('pecas/7/foto com espaço.jpg')).toBe('https://fotos.invalid/pecas/7/foto%20com%20espa%C3%A7o.jpg');
  });

  it('ainda não há miniaturas: miniaturaUrl = null', async () => {
    expect(await criarFotosProvisorias().urlMiniatura('pecas/7/42.jpg', 'processada')).toBeNull();
  });
});

describe('GET /pieces (WDB-01)', () => {
  function montar(repo = {}) {
    const pecas = { listar: vi.fn(async () => ({ itens: [CASACO], total: 31 })), ...repo };
    const app = criarApp({ logger, chaveInterna: CHAVE, pecas, fotos: criarFotosProvisorias() });
    const pedir = (caminho) => request(app).get(`/api/v1${caminho}`).set('X-Internal-Api-Key', CHAVE);
    return { pecas, pedir };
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

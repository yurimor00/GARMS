// Testes da validação dos pedidos (formato do 422 VALIDACAO com `campos`).
import { describe, expect, it } from 'vitest';
import { ErroApi } from '@garms/common';
import { validarFiltrosPecas, validarIdUtilizador, validarPecaCriar } from '../src/validacao.js';

/** Corre a função e devolve os `campos` do 422 (falha o teste se não lançar um 422). */
function camposDoErro(funcao) {
  try {
    funcao();
  } catch (erro) {
    expect(erro).toBeInstanceOf(ErroApi);
    expect(erro.estado).toBe(422);
    expect(erro.codigo).toBe('VALIDACAO');
    return erro.campos;
  }
  throw new Error('devia ter lançado 422');
}

describe('validarIdUtilizador', () => {
  it('aceita um inteiro ≥ 1', () => {
    expect(validarIdUtilizador({ idUtilizador: '7' })).toBe(7);
  });

  it.each([undefined, '', 'abc', '0', '-2', '7.5', '1e3', ['7', '8']])('recusa %j', (valor) => {
    expect(camposDoErro(() => validarIdUtilizador({ idUtilizador: valor }))).toEqual([
      { campo: 'idUtilizador', erro: 'tem de ser um inteiro maior ou igual a 1' },
    ]);
  });
});

describe('validarFiltrosPecas (GET /pieces)', () => {
  it('só com idUtilizador: página 1 com 24 peças (valores por omissão do contrato)', () => {
    expect(validarFiltrosPecas({ idUtilizador: '7' })).toEqual({ idUtilizador: 7, page: 1, size: 24 });
  });

  it('todos os filtros, já limpos e convertidos', () => {
    const filtros = validarFiltrosPecas({
      idUtilizador: '7',
      ids: '12, 18,31,12',
      q: '  casaco ',
      idCategoria: '3',
      estacao: 'outono',
      corNome: 'azul',
      favorita: 'true',
      page: '2',
      size: '10',
    });
    expect(filtros).toEqual({
      idUtilizador: 7,
      ids: [12, 18, 31],
      q: 'casaco',
      idCategoria: 3,
      estacao: 'outono',
      corNome: 'azul',
      favorita: true,
      page: 2,
      size: 10,
    });
  });

  it('favorita=false é um filtro (não é o mesmo que não enviar)', () => {
    expect(validarFiltrosPecas({ idUtilizador: '7', favorita: 'false' }).favorita).toBe(false);
  });

  it('texto vazio em q e corNome conta como não enviado', () => {
    expect(validarFiltrosPecas({ idUtilizador: '7', q: '   ', corNome: '' })).toEqual({ idUtilizador: 7, page: 1, size: 24 });
  });

  it('junta todos os erros num só 422', () => {
    const campos = camposDoErro(() =>
      validarFiltrosPecas({
        idUtilizador: 'x',
        ids: '1,abc',
        q: 'a'.repeat(46),
        idCategoria: '0',
        estacao: 'monção',
        corNome: ['azul', 'preto'],
        favorita: 'sim',
        page: '0',
        size: '101',
      }),
    );
    expect(campos.map((c) => c.campo)).toEqual([
      'idUtilizador',
      'ids',
      'q',
      'idCategoria',
      'estacao',
      'corNome',
      'favorita',
      'page',
      'size',
    ]);
  });

  it('ids: recusa lista vazia e mais de 100 ids', () => {
    expect(camposDoErro(() => validarFiltrosPecas({ idUtilizador: '7', ids: '' }))[0].campo).toBe('ids');
    const muitos = Array.from({ length: 101 }, (_, i) => i + 1).join(',');
    expect(camposDoErro(() => validarFiltrosPecas({ idUtilizador: '7', ids: muitos }))).toEqual([
      { campo: 'ids', erro: 'máximo 100 ids' },
    ]);
  });

  it('size: aceita o máximo 100 e recusa não inteiros', () => {
    expect(validarFiltrosPecas({ idUtilizador: '7', size: '100' }).size).toBe(100);
    expect(camposDoErro(() => validarFiltrosPecas({ idUtilizador: '7', size: 'dez' }))[0].campo).toBe('size');
  });
});

describe('validarPecaCriar (POST /pieces)', () => {
  const VALIDA = {
    idUtilizador: 7,
    foto: 'pecas/7/2b1f0c.jpg',
    nome: '  Casaco impermeável ',
    idCategoria: 3,
    estacao: ['inverno', 'outono'],
    corNome: 'azul-marinho',
    corCodigo: '#1e3a8a',
    etiquetasMeteo: [6, 1],
  };

  it('devolve os dados limpos: nome sem espaços, estações pela ordem do SET, cor em maiúsculas', () => {
    expect(validarPecaCriar({ ...VALIDA, extra: 'ignorado' })).toEqual({
      idUtilizador: 7,
      foto: 'pecas/7/2b1f0c.jpg',
      nome: 'Casaco impermeável',
      idCategoria: 3,
      estacao: ['outono', 'inverno'],
      corNome: 'azul-marinho',
      corCodigo: '#1E3A8A',
      etiquetasMeteo: [6, 1],
    });
  });

  it('etiquetasMeteo é opcional e pode ir vazia', () => {
    const { etiquetasMeteo: _, ...semEtiquetas } = VALIDA;
    expect(validarPecaCriar(semEtiquetas).etiquetasMeteo).toEqual([]);
    expect(validarPecaCriar({ ...VALIDA, etiquetasMeteo: [] }).etiquetasMeteo).toEqual([]);
  });

  it('corpo vazio (ou que não é objeto): todos os obrigatórios em falta', () => {
    for (const corpo of [undefined, {}, [], 'texto']) {
      expect(camposDoErro(() => validarPecaCriar(corpo)).map((c) => c.campo)).toEqual([
        'idUtilizador',
        'foto',
        'nome',
        'idCategoria',
        'estacao',
        'corNome',
        'corCodigo',
      ]);
    }
  });

  it('junta todos os erros de formato num só 422', () => {
    const campos = camposDoErro(() =>
      validarPecaCriar({
        idUtilizador: '7',
        foto: '',
        nome: 'a'.repeat(46),
        idCategoria: 0,
        estacao: ['outono', 'outono'],
        corNome: 42,
        corCodigo: 'azul',
        etiquetasMeteo: [1, 1],
      }),
    );
    expect(campos).toEqual([
      { campo: 'idUtilizador', erro: 'tem de ser um inteiro maior ou igual a 1' },
      { campo: 'foto', erro: 'texto obrigatório' },
      { campo: 'nome', erro: 'máximo 45 caracteres' },
      { campo: 'idCategoria', erro: 'tem de ser um inteiro maior ou igual a 1' },
      { campo: 'estacao', erro: 'lista sem repetidos, com pelo menos um de: primavera, verao, outono, inverno' },
      { campo: 'corNome', erro: 'texto obrigatório' },
      { campo: 'corCodigo', erro: 'formato #RRGGBB' },
      { campo: 'etiquetasMeteo', erro: 'lista de inteiros maiores ou iguais a 1, sem repetidos' },
    ]);
  });

  it('estacao: recusa lista vazia e estações que não existem', () => {
    expect(camposDoErro(() => validarPecaCriar({ ...VALIDA, estacao: [] }))[0].campo).toBe('estacao');
    expect(camposDoErro(() => validarPecaCriar({ ...VALIDA, estacao: ['monção'] }))[0].campo).toBe('estacao');
  });
});

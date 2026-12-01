// Testes da validação dos pedidos (formato do 422 VALIDACAO com `campos`).
import { describe, expect, it } from 'vitest';
import { ErroApi } from '@garms/common';
import { validarFiltrosPecas, validarIdUtilizador } from '../src/validacao.js';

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

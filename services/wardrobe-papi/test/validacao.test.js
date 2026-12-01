// Testes da validação dos pedidos da Wardrobe PAPI (formato do 422 VALIDACAO com `campos`).
import { describe, expect, it } from 'vitest';
import { ErroApi } from '@garms/common';
import { validarFiltrosPecas, validarIdPeca } from '../src/validacao.js';

/** Corre a função e devolve os `campos` do 422 (falha o teste se não lançar um 422). */
export function camposDoErro(funcao) {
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

describe('validarFiltrosPecas (GET /pieces)', () => {
  it('sem filtros: página 1 com 24 peças (valores por omissão do contrato)', () => {
    expect(validarFiltrosPecas({})).toEqual({ page: 1, size: 24 });
  });

  it('todos os filtros do contrato, limpos e convertidos; ids e idUtilizador não fazem parte', () => {
    expect(
      validarFiltrosPecas({
        q: ' casaco ',
        idCategoria: '3',
        estacao: 'outono',
        corNome: 'azul',
        favorita: 'false',
        page: '2',
        size: '100',
        ids: '1,2',
        idUtilizador: '8',
      }),
    ).toEqual({ q: 'casaco', idCategoria: 3, estacao: 'outono', corNome: 'azul', favorita: false, page: 2, size: 100 });
  });

  it('texto vazio em q e corNome conta como não enviado', () => {
    expect(validarFiltrosPecas({ q: '  ', corNome: '' })).toEqual({ page: 1, size: 24 });
  });

  it('junta todos os erros num só 422', () => {
    const campos = camposDoErro(() =>
      validarFiltrosPecas({
        q: 'a'.repeat(46),
        idCategoria: 'x',
        estacao: 'monção',
        corNome: ['a', 'b'],
        favorita: 'sim',
        page: '0',
        size: '101',
      }),
    );
    expect(campos.map((c) => c.campo)).toEqual(['q', 'idCategoria', 'estacao', 'corNome', 'favorita', 'page', 'size']);
  });
});

describe('validarIdPeca', () => {
  it('aceita um inteiro ≥ 1', () => {
    expect(validarIdPeca({ idPeca: '42' })).toBe(42);
  });

  it.each(['abc', '0', '7.5', '-1', '1e3'])('recusa %s', (idPeca) => {
    expect(camposDoErro(() => validarIdPeca({ idPeca }))).toEqual([
      { campo: 'idPeca', erro: 'tem de ser um inteiro maior ou igual a 1' },
    ]);
  });
});

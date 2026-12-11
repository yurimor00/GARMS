import { describe, expect, it, vi } from 'vitest';
import { criarRepositorioPecas } from '../src/pecas.js';
import { criarRepositorioConjuntos } from '../src/conjuntos.js';
import { criarRepositorioRegistosUso } from '../src/registosUso.js';
import { SQL_CONTA_PARTILHADA, SQL_ELIMINACAO_PENDENTE } from '../src/contaAtivaTransacao.js';

const IMAGEM = 'pecas/7/imagem.jpg';
const PECA = {
  idUtilizador: 7, foto: IMAGEM, nome: 'Casaco', idCategoria: 2,
  estacao: ['inverno'], corNome: 'azul', corCodigo: '#123456', etiquetasMeteo: [],
};
const CONJUNTO = { idUtilizador: 7, nome: 'Dia frio', codigoEstilo: null, pecas: [42] };
const REGISTO = { idUtilizador: 7, idConjunto: 11, dataUso: '2026-12-11', origem: 'manual', condicaoMeteo: null, temperatura: null };

function montar({ existe = true, pendente = true, indisponivel = false } = {}) {
  const ordem = [];
  const ligacao = {
    beginTransaction: vi.fn(async () => { ordem.push('begin'); }),
    execute: vi.fn(async (sql, params) => {
      if (sql === SQL_CONTA_PARTILHADA) {
        ordem.push('bloquear-conta');
        if (indisponivel) throw new Error('MySQL indisponivel');
        return [existe ? [{ idUtilizador: params[0] }] : []];
      }
      if (sql === SQL_ELIMINACAO_PENDENTE) {
        ordem.push('pendente');
        return [pendente ? [{ idUtilizador: params[0] }] : []];
      }
      ordem.push('ESCRITA_INDEVIDA');
      throw new Error(`Escrita indevida durante eliminacao: ${sql}`);
    }),
    commit: vi.fn(async () => { ordem.push('commit'); }),
    rollback: vi.fn(async () => { ordem.push('rollback'); }),
    release: vi.fn(() => { ordem.push('release'); }),
  };
  const pool = {
    getConnection: vi.fn(async () => ligacao),
    execute: vi.fn(async () => { throw new Error('Consulta fora de transacao indevida'); }),
  };
  return { ligacao, pool, ordem };
}

const operacoes = [
  ['criar peça', (pool) => criarRepositorioPecas(pool).criar(PECA), '422'],
  ['alterar peça', (pool) => criarRepositorioPecas(pool).alterar(7, 42, { nome: 'Novo' }), null],
  ['criar conjunto', (pool) => criarRepositorioConjuntos(pool).criar(CONJUNTO), '422'],
  ['alterar conjunto', (pool) => criarRepositorioConjuntos(pool).alterar(7, 11, { nome: 'Novo' }), null],
  ['eliminar conjunto', (pool) => criarRepositorioConjuntos(pool).eliminar(7, 11), false],
  ['criar registo de uso', (pool) => criarRepositorioRegistosUso(pool).criar(REGISTO), null],
];

describe('SCRUM-49: nenhuma escrita Wardrobe apos intencao de eliminacao', () => {
  it.each(operacoes)('%s respeita a conta pendente', async (_, operacao, esperado) => {
    const { pool, ligacao, ordem } = montar();
    if (esperado === '422') {
      await expect(operacao(pool)).rejects.toMatchObject({ estado: 422, codigo: 'VALIDACAO' });
    } else {
      await expect(operacao(pool)).resolves.toBe(esperado);
    }
    expect(ordem).toEqual(['begin', 'bloquear-conta', 'pendente', 'rollback', 'release']);
    expect(ligacao.commit).not.toHaveBeenCalled();
    expect(pool.execute).not.toHaveBeenCalled();
  });

  it('conta ja eliminada: nao consulta tarefas nem modifica outras contas', async () => {
    const { pool, ordem } = montar({ existe: false });
    await expect(criarRepositorioConjuntos(pool).eliminar(7, 11)).resolves.toBe(false);
    expect(ordem).toEqual(['begin', 'bloquear-conta', 'rollback', 'release']);
  });

  it('MySQL indisponivel: falha fechada e faz rollback', async () => {
    const { pool, ordem } = montar({ indisponivel: true });
    await expect(criarRepositorioRegistosUso(pool).criar(REGISTO)).rejects.toThrow('MySQL indisponivel');
    expect(ordem).toEqual(['begin', 'bloquear-conta', 'rollback', 'release']);
  });
});

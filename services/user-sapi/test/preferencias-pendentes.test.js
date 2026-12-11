import { describe, expect, it, vi } from 'vitest';
import { criarRepositorioPreferencias } from '../src/preferencias.js';
import { adaptarPoolTransacional, adaptarLigacaoTransacional } from './suporte-transacoes.js';

// SCRUM-49: testes adicionais, sem substituir os testes do SCRUM-124.
function montarPool(respostas) {
  const fila = [...respostas];
  return adaptarPoolTransacional({
    execute: vi.fn(async () => {
      if (!fila.length) throw new Error('Pedido MySQL inesperado no teste');
      return fila.shift();
    }),
  });
}

const LINHA = {
  localizacaoAtiva: 0,
  cidade: 'Ponta Delgada',
  latitude: '37.740000',
  longitude: '-25.670000',
  notificacoesAtivas: 1,
  lembretesEventosAtivos: 0,
  priorizarFavorito: 1,
  evitarRepeticao: 0,
  aprenderComUso: 1,
};

describe('SCRUM-49: protecao das preferencias em eliminacao pendente', () => {
  it('nao devolve preferencias de conta pendente', async () => {
    // O MySQL nao devolve a linha porque o SELECT contem NOT EXISTS.
    const pool = montarPool([[[]]]);
    expect(await criarRepositorioPreferencias(pool).obter(7)).toBeNull();
    expect(pool.execute).toHaveBeenCalledOnce();
    const [sql, params] = pool.execute.mock.calls[0];
    expect(sql).toContain('FROM PreferenciaUtilizador WHERE idUtilizador = ?');
    expect(sql).toContain('NOT EXISTS');
    expect(sql).toContain('EliminacaoContaPendente');
    expect(params).toEqual([7]);
  });

  it('protege tambem a leitura dos estilos e mantem a conversao dos dados', async () => {
    const pool = montarPool([[[LINHA]], [[{ estilo: 'casual' }]]]);
    const preferencias = await criarRepositorioPreferencias(pool).obter(7);
    expect(preferencias).toMatchObject({
      estilos: ['casual'],
      cidade: 'Ponta Delgada',
      notificacoesAtivas: true,
      lembretesEventosAtivos: false,
    });
    const [sql, params] = pool.execute.mock.calls[1];
    expect(sql).toContain('FROM EstiloUtilizador WHERE idUtilizador = ?');
    expect(sql).toContain('NOT EXISTS');
    expect(sql).toContain('EliminacaoContaPendente');
    expect(params).toEqual([7]);
  });

  it('rejeita substituicao de estilos quando a conta esta pendente', async () => {
    const ligacao = adaptarLigacaoTransacional({
      beginTransaction: vi.fn(async () => {}),
      execute: vi.fn(async () => { throw new Error('Nao deve chegar ao UPDATE'); }),
      rollback: vi.fn(async () => {}),
      commit: vi.fn(async () => {}),
      release: vi.fn(),
    }, { pendente: true });
    const pool = { getConnection: vi.fn(async () => ligacao) };
    expect(await criarRepositorioPreferencias(pool).substituirEstilos(7, {
      estilos: ['boho'], priorizarFavorito: true,
      evitarRepeticao: false, aprenderComUso: true,
    })).toBeNull();
    expect(ligacao.execute.mock.calls[0][0]).toContain('FOR UPDATE');
    expect(ligacao.execute.mock.calls[1][0]).toContain('EliminacaoContaPendente');
    expect(ligacao.execute).toHaveBeenCalledTimes(2);
    expect(ligacao.rollback).toHaveBeenCalledOnce();
    expect(ligacao.commit).not.toHaveBeenCalled();
    expect(ligacao.release).toHaveBeenCalledOnce();
  });

  it('nao altera notificacoes nem localizacao se a conta estiver pendente', async () => {
    const pool = montarPool([[{ affectedRows: 0 }], [[]]]);
    const repo = criarRepositorioPreferencias(pool);
    expect(await repo.alterar(7, {
      notificacoesAtivas: false,
      cidade: null,
      lembretesEventosAtivos: true,
    })).toBeNull();
    const [sql, params] = pool.execute.mock.calls[0];
    expect(sql).toContain('UPDATE PreferenciaUtilizador');
    expect(sql).toContain('NOT EXISTS');
    expect(sql).toContain('EliminacaoContaPendente');
    expect(params).toEqual([null, 0, 1, 7]);
    expect(pool.execute).toHaveBeenCalledTimes(2);
    expect(pool.execute.mock.calls[1][0]).toContain('NOT EXISTS');
  });
});

// SCRUM49_PASSO214_ADAPTADO
// SCRUM49_PASSO210_SQL_GUARDS: assercoes adaptadas aos filtros de eliminacao pendente.
// SCRUM-124: testes unitários do acesso às tabelas PreferenciaUtilizador e EstiloUtilizador,
// com um pool do MySQL falso. Os testes contra o MySQL real ficam no pytest (tests/api).
import { describe, expect, it, vi } from 'vitest';
import { adaptarPoolTransacional, adaptarLigacaoTransacional, chamadasSemGuarda } from './suporte-transacoes.js';
import { criarRepositorioPreferencias } from '../src/preferencias.js';

// Linha tal como o mysql2 a devolve: TINYINT(1) chega como 0/1 e DECIMAL como texto
const LINHA_BD = {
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

// O mesmo, já no formato PreferenciasUtilizador do contrato
const PREFERENCIAS = {
  estilos: ['casual', 'boho'],
  priorizarFavorito: true,
  evitarRepeticao: false,
  aprenderComUso: true,
  localizacaoAtiva: false,
  cidade: 'Ponta Delgada',
  latitude: 37.74,
  longitude: -25.67,
  notificacoesAtivas: true,
  lembretesEventosAtivos: false,
};

/** Pool ou ligação falsos: cada execute devolve a resposta seguinte da lista (ou lança, se for um Error). */
function execFalso(respostas) {
  const fila = [...respostas];
  return vi.fn(async () => {
    const r = fila.shift();
    if (r instanceof Error) throw r;
    return r;
  });
}

function ligacaoFalsa(respostas) {
  return adaptarLigacaoTransacional({
    beginTransaction: vi.fn(async () => {}),
    commit: vi.fn(async () => {}),
    rollback: vi.fn(async () => {}),
    release: vi.fn(),
    execute: execFalso(respostas),
  });
}

describe('User SAPI: repositório de preferências', () => {
  it('PER-04 obter: junta as duas tabelas e converte 0/1 em booleanos e DECIMAL em números', async () => {
    const pool = { execute: execFalso([[[LINHA_BD]], [[{ estilo: 'casual' }, { estilo: 'boho' }]]]) };
    const repo = criarRepositorioPreferencias(adaptarPoolTransacional(pool));

    expect(await repo.obter(7)).toEqual(PREFERENCIAS);

    const [sqlPref, paramsPref] = pool.execute.mock.calls[0];
    expect(sqlPref).toContain('FROM PreferenciaUtilizador WHERE idUtilizador = ?');
    expect(sqlPref).toContain('NOT EXISTS');
    expect(paramsPref).toEqual([7]);
    const [sqlEstilos, paramsEstilos] = pool.execute.mock.calls[1];
    expect(sqlEstilos).toContain('FROM EstiloUtilizador WHERE idUtilizador = ?');
    expect(sqlEstilos).toContain('NOT EXISTS');
    expect(paramsEstilos).toEqual([7]);
  });

  it('obter: cidade e coordenadas a null ficam null; sem estilos dá lista vazia', async () => {
    const linha = { ...LINHA_BD, cidade: null, latitude: null, longitude: null };
    const pool = { execute: execFalso([[[linha]], [[]]]) };
    const prefs = await criarRepositorioPreferencias(adaptarPoolTransacional(pool)).obter(7);
    expect(prefs).toMatchObject({ estilos: [], cidade: null, latitude: null, longitude: null });
  });

  it('obter devolve null quando o utilizador não existe (e não chega a ler os estilos)', async () => {
    const pool = { execute: execFalso([[[]]]) };
    expect(await criarRepositorioPreferencias(adaptarPoolTransacional(pool)).obter(999)).toBeNull();
    expect(pool.execute).toHaveBeenCalledTimes(1);
  });

  it('PER-05 substituirEstilos: numa transação, bloqueia a linha, atualiza as opções e troca os estilos', async () => {
    const ligacao = ligacaoFalsa([
      [[{ idPreferenciaUtilizador: 3 }]], // SELECT ... FOR UPDATE
      [{ affectedRows: 1 }], // UPDATE
      [{ affectedRows: 2 }], // DELETE
      [{ affectedRows: 2 }], // INSERT
    ]);
    const pool = { getConnection: vi.fn(async () => ligacao) };
    const dados = { estilos: ['casual', 'boho'], priorizarFavorito: true, evitarRepeticao: false, aprenderComUso: true };

    expect(await criarRepositorioPreferencias(adaptarPoolTransacional(pool)).substituirEstilos(7, dados)).toEqual(dados);

    const chamadas = chamadasSemGuarda(ligacao);
    expect(chamadas[0][0]).toContain('SELECT idPreferenciaUtilizador FROM PreferenciaUtilizador WHERE idUtilizador = ?');
    expect(chamadas[0][0]).toContain('NOT EXISTS');
    expect(chamadas[0][1]).toEqual([7]);
    expect(chamadas[1][0]).toContain('UPDATE PreferenciaUtilizador SET priorizarFavorito = ?, evitarRepeticao = ?, aprenderComUso = ? WHERE idUtilizador = ?');
    expect(chamadas[1][0]).toContain('NOT EXISTS');
    expect(chamadas[1][1]).toEqual([1, 0, 1, 7]);
    expect(chamadas[2]).toEqual(['DELETE FROM EstiloUtilizador WHERE idUtilizador = ?', [7]]);
    expect(chamadas[3]).toEqual([
      'INSERT INTO EstiloUtilizador (idUtilizador, estilo) VALUES (?, ?), (?, ?)',
      [7, 'casual', 7, 'boho'],
    ]);
    expect(ligacao.beginTransaction).toHaveBeenCalled();
    expect(ligacao.commit).toHaveBeenCalled();
    expect(ligacao.release).toHaveBeenCalled();
  });

  it('substituirEstilos com lista vazia apaga os estilos e não faz INSERT', async () => {
    const ligacao = ligacaoFalsa([[[{ idPreferenciaUtilizador: 3 }]], [{}], [{}]]);
    const pool = { getConnection: vi.fn(async () => ligacao) };
    const dados = { estilos: [], priorizarFavorito: false, evitarRepeticao: false, aprenderComUso: false };

    expect(await criarRepositorioPreferencias(adaptarPoolTransacional(pool)).substituirEstilos(7, dados)).toEqual(dados);
    expect(ligacao.execute).toHaveBeenCalledTimes(5);
    expect(ligacao.commit).toHaveBeenCalled();
  });

  it('substituirEstilos devolve null quando o utilizador não existe, sem escrever nada', async () => {
    const ligacao = ligacaoFalsa([[[]]]);
    const pool = { getConnection: vi.fn(async () => ligacao) };
    const dados = { estilos: ['casual'], priorizarFavorito: true, evitarRepeticao: true, aprenderComUso: true };

    expect(await criarRepositorioPreferencias(adaptarPoolTransacional(pool)).substituirEstilos(999, dados)).toBeNull();
    expect(ligacao.execute).toHaveBeenCalledTimes(3);
    expect(ligacao.commit).not.toHaveBeenCalled();
    expect(ligacao.rollback).toHaveBeenCalled();
    expect(ligacao.release).toHaveBeenCalled();
  });

  it('substituirEstilos faz rollback e volta a lançar se a BD falhar a meio (nunca fica sem estilos)', async () => {
    const falha = new Error('ligação perdida');
    const ligacao = ligacaoFalsa([[[{ idPreferenciaUtilizador: 3 }]], [{}], [{}], falha]);
    const pool = { getConnection: vi.fn(async () => ligacao) };
    const dados = { estilos: ['casual'], priorizarFavorito: true, evitarRepeticao: true, aprenderComUso: true };

    await expect(criarRepositorioPreferencias(adaptarPoolTransacional(pool)).substituirEstilos(7, dados)).rejects.toBe(falha);
    expect(ligacao.rollback).toHaveBeenCalled();
    expect(ligacao.commit).not.toHaveBeenCalled();
    expect(ligacao.release).toHaveBeenCalled();
  });

  it('PER-06 / SUG-05 alterar: só os campos enviados, booleanos como 0/1, e devolve as preferências completas', async () => {
    const pool = {
      execute: execFalso([[{ affectedRows: 1 }], [[LINHA_BD]], [[{ estilo: 'casual' }, { estilo: 'boho' }]]]),
    };
    const resultado = await criarRepositorioPreferencias(adaptarPoolTransacional(pool)).alterar(7, { notificacoesAtivas: true, cidade: null });

    expect(resultado).toEqual(PREFERENCIAS);
    expect(pool.execute.mock.calls[0][0]).toContain('UPDATE PreferenciaUtilizador SET cidade = ?, notificacoesAtivas = ? WHERE idUtilizador = ?');
    expect(pool.execute.mock.calls[0][0]).toContain('NOT EXISTS');
    expect(pool.execute.mock.calls[0][1]).toEqual([null, 1, 7]);
  });

  it('SCRUM-97: guarda os lembretes independentemente dos alertas meteorológicos', async () => {
    const linha = { ...LINHA_BD, notificacoesAtivas: 1, lembretesEventosAtivos: 1 };
    const pool = { execute: execFalso([[{ affectedRows: 1 }], [[linha]], [[]]]) };
    const resultado = await criarRepositorioPreferencias(adaptarPoolTransacional(pool)).alterar(7, { lembretesEventosAtivos: true });
    const [sql, parametros] = pool.execute.mock.calls[0];

    expect(sql).toContain(
      'UPDATE PreferenciaUtilizador SET lembretesEventosAtivos = ? WHERE idUtilizador = ?',
    );

    expect(sql).toContain('AND NOT EXISTS (');
    expect(sql).toContain('FROM EliminacaoContaPendente ep');

    expect(parametros).toEqual([1, 7]);

    expect(resultado.notificacoesAtivas).toBe(true);
    expect(resultado.lembretesEventosAtivos).toBe(true);
  });

  it('alterar devolve null quando o utilizador não existe', async () => {
    const pool = { execute: execFalso([[{ affectedRows: 0 }], [[]]]) };
    expect(await criarRepositorioPreferencias(adaptarPoolTransacional(pool)).alterar(999, { notificacoesAtivas: false })).toBeNull();
  });

  it('alterar ignora nomes de coluna fora da lista (nunca entram no texto do SQL)', async () => {
    const pool = { execute: execFalso([[{}], [[LINHA_BD]], [[]]]) };
    await criarRepositorioPreferencias(adaptarPoolTransacional(pool)).alterar(7, { notificacoesAtivas: false, 'idUtilizador = 1; --': 1 });
    expect(pool.execute.mock.calls[0][0]).toContain('UPDATE PreferenciaUtilizador SET notificacoesAtivas = ? WHERE idUtilizador = ?');
    expect(pool.execute.mock.calls[0][0]).toContain('NOT EXISTS');
  });
});

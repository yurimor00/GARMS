// Testes do registo de uso na Wardrobe SAPI (SCRUM-33 / HIS-01): repositório com um pool do MySQL falso
// e rota POST /wear-logs com um repositório falso.
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { SQL_CONTA_PARTILHADA, SQL_ELIMINACAO_PENDENTE } from '../src/contaAtivaTransacao.js';
import { criarLogger } from '@garms/common';
import { criarApp } from '../src/app.js';
import { criarFotosSemArmazenamento } from '../src/fotos.js';
import { criarRepositorioRegistosUso, ordenarUsos } from '../src/registosUso.js';
import { validarAgregadosUso, validarRegistoUsoCriar, validarRegistosUsoListar } from '../src/rotas/registosUso.js';

const logger = criarLogger({ servico: 'wardrobe-sapi', nivel: 'silent' });
const CHAVE = 'chave-de-teste';

const DADOS = {
  idUtilizador: 7,
  idConjunto: 9,
  dataUso: '2026-12-09',
  origem: 'manual',
  condicaoMeteo: 'chuva',
  temperatura: 17.5,
};

const LINHA_REGISTO = {
  idRegistoUso: 130,
  dataUso: new Date('2026-12-09T00:00:00Z'),
  idConjunto: 9,
  nomeConjunto: 'Ida à faculdade',
  origem: 'manual',
  condicaoMeteo: 'chuva',
  temperatura: '17.5',
};

const REGISTO = {
  idRegistoUso: 130,
  dataUso: '2026-12-09',
  idConjunto: 9,
  nomeConjunto: 'Ida à faculdade',
  origem: 'manual',
  condicaoMeteo: 'chuva',
  temperatura: 17.5,
  pecas: [
    { idPeca: 42, foto: 'pecas/7/42.jpg', estadoFoto: 'processada', eliminada: false },
    { idPeca: 45, foto: null, estadoFoto: 'pendente', eliminada: false },
  ],
};

/** Ligação falsa: cada execute devolve a próxima resposta da fila. */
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

function montarPool(ligacao) {
  return {
    getConnection: vi.fn(async () => ligacao),
    execute: vi.fn(async (sql) =>
      sql.includes('FROM RegistoUsoPeca')
        ? [[
            { idPeca: 42, foto: 'pecas/7/42.jpg', estadoFoto: 'processada', eliminadaData: null },
            { idPeca: 45, foto: null, estadoFoto: 'pendente', eliminadaData: null },
          ]]
        : [[LINHA_REGISTO]],
    ),
  };
}

describe('Wardrobe SAPI: repositório dos registos de uso, criar (HIS-01)', () => {
  it('copia o nome e as peças ativas do conjunto, grava numa transação e devolve o registo', async () => {
    const ligacao = ligacaoFalsa([
      [[{ nome: 'Ida à faculdade' }]],
      [[
        { idPeca: 42, eliminadaData: null },
        { idPeca: 45, eliminadaData: null },
        { idPeca: 50, eliminadaData: new Date() },
      ]],
      [{ insertId: 130 }],
      [{ affectedRows: 2 }],
    ]);
    const pool = montarPool(ligacao);

    const registo = await criarRepositorioRegistosUso(pool).criar(DADOS);

    expect(registo).toEqual(REGISTO);
    expect(ligacao.beginTransaction).toHaveBeenCalled();
    expect(ligacao.commit).toHaveBeenCalled();
    expect(ligacao.release).toHaveBeenCalled();

    const [sqlConjunto, paramsConjunto] = chamadasNegocio(ligacao)[0];
    expect(sqlConjunto).toContain('idUtilizador = ?');
    expect(paramsConjunto).toEqual([9, 7]);

    const [, paramsRegisto] = chamadasNegocio(ligacao)[2];
    expect(paramsRegisto).toEqual([7, 9, '2026-12-09', 'Ida à faculdade', 'chuva', 17.5, 'manual']);

    // A peça eliminada (50) não entra no registo
    const [sqlPecas, paramsPecas] = chamadasNegocio(ligacao)[3];
    expect(sqlPecas).toContain('INSERT INTO RegistoUsoPeca');
    expect(paramsPecas).toEqual([130, 42, 130, 45]);
  });

  it('se todas as peças estiverem eliminadas, copia-as todas (o registo nunca fica sem peças)', async () => {
    const eliminada = new Date();
    const ligacao = ligacaoFalsa([
      [[{ nome: 'Antigo' }]],
      [[
        { idPeca: 42, eliminadaData: eliminada },
        { idPeca: 45, eliminadaData: eliminada },
      ]],
      [{ insertId: 131 }],
      [{ affectedRows: 2 }],
    ]);
    await criarRepositorioRegistosUso(montarPool(ligacao)).criar(DADOS);
    expect(chamadasNegocio(ligacao)[3][1]).toEqual([131, 42, 131, 45]);
  });

  it('conjunto inexistente ou de outra pessoa: devolve null, sem gravar nada', async () => {
    const ligacao = ligacaoFalsa([[[]]]);
    const registo = await criarRepositorioRegistosUso(montarPool(ligacao)).criar(DADOS);

    expect(registo).toBeNull();
    expect(chamadasNegocio(ligacao)).toHaveLength(1);
    expect(ligacao.rollback).toHaveBeenCalled();
    expect(ligacao.commit).not.toHaveBeenCalled();
    expect(ligacao.release).toHaveBeenCalled();
  });

  it('se o INSERT falhar: rollback, liberta a ligação e o erro sobe', async () => {
    const falha = new Error('ligação perdida');
    const ligacao = ligacaoFalsa([[[{ nome: 'X' }]], [[{ idPeca: 42, eliminadaData: null }]], falha]);
    await expect(criarRepositorioRegistosUso(montarPool(ligacao)).criar(DADOS)).rejects.toBe(falha);
    expect(ligacao.rollback).toHaveBeenCalled();
    expect(ligacao.release).toHaveBeenCalled();
  });
});

describe('Wardrobe SAPI: validação do POST /wear-logs', () => {
  it('aceita o pedido mínimo e põe origem manual e o tempo a null', () => {
    expect(validarRegistoUsoCriar({ idUtilizador: 7, idConjunto: 9, dataUso: '2026-12-09' })).toEqual({
      idUtilizador: 7,
      idConjunto: 9,
      dataUso: '2026-12-09',
      origem: 'manual',
      condicaoMeteo: null,
      temperatura: null,
    });
  });

  it('junta todos os campos errados num só 422', () => {
    let erro;
    try {
      validarRegistoUsoCriar({ idUtilizador: 0, idConjunto: 'x', dataUso: '2026-02-30', origem: 'outra', temperatura: '20' });
    } catch (e) {
      erro = e;
    }
    expect(erro).toMatchObject({ estado: 422, codigo: 'VALIDACAO' });
    expect(erro.campos.map((c) => c.campo)).toEqual(['idUtilizador', 'idConjunto', 'dataUso', 'origem', 'temperatura']);
  });
});

describe('Wardrobe SAPI: POST /wear-logs (HIS-01)', () => {
  function montar(criar) {
    const registosUso = { criar: vi.fn(criar) };
    const app = criarApp({ logger, chaveInterna: CHAVE, registosUso, fotos: criarFotosSemArmazenamento() });
    const enviar = (corpo) => request(app).post('/api/v1/wear-logs').set('X-Internal-Api-Key', CHAVE).send(corpo);
    return { registosUso, enviar };
  }

  it('201 com o RegistoUso e as peças no formato PecaNoConjunto', async () => {
    const { enviar, registosUso } = montar(async () => REGISTO);
    const res = await enviar(DADOS);

    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      ...REGISTO,
      pecas: [
        { idPeca: 42, eliminada: false, miniaturaUrl: null },
        { idPeca: 45, eliminada: false, miniaturaUrl: null },
      ],
    });
    expect(registosUso.criar).toHaveBeenCalledWith(DADOS);
  });

  it('404 se o conjunto não existir ou for de outra pessoa', async () => {
    const { enviar } = montar(async () => null);
    const res = await enviar(DADOS);
    expect(res.status).toBe(404);
    expect(res.body.codigo).toBe('NAO_ENCONTRADO');
  });

  it('422 com o corpo inválido, sem chamar o repositório', async () => {
    const { enviar, registosUso } = montar(async () => REGISTO);
    const res = await enviar({ idUtilizador: 7 });
    expect(res.status).toBe(422);
    expect(res.body.campos.map((c) => c.campo)).toEqual(['idConjunto', 'dataUso']);
    expect(registosUso.criar).not.toHaveBeenCalled();
  });

  it('401 sem a chave interna', async () => {
    const { registosUso } = montar(async () => REGISTO);
    const app = criarApp({ logger, chaveInterna: CHAVE, registosUso, fotos: criarFotosSemArmazenamento() });
    const res = await request(app).post('/api/v1/wear-logs').send(DADOS);
    expect(res.status).toBe(401);
  });
});


describe('Wardrobe SAPI: repositório dos registos de uso, listar (HIS-02)', () => {
  it('filtra pelo utilizador e pelo período, do mais recente para o mais antigo, com as peças de cada registo', async () => {
    const pool = {
      execute: vi.fn(async (sql) =>
        sql.includes('FROM RegistoUsoPeca')
          ? [[
              { idRegistoUso: 131, idPeca: 44, foto: null, estadoFoto: 'pendente', eliminadaData: null },
              { idRegistoUso: 130, idPeca: 42, foto: 'pecas/7/42.jpg', estadoFoto: 'processada', eliminadaData: new Date() },
            ]]
          : [[
              { ...LINHA_REGISTO, idRegistoUso: 131, dataUso: new Date('2026-12-10T00:00:00Z'), condicaoMeteo: null, temperatura: null },
              LINHA_REGISTO,
            ]],
      ),
    };

    const registos = await criarRepositorioRegistosUso(pool).listar(7, { desde: '2026-12-07', ate: '2026-12-13' });

    const [sql, params] = pool.execute.mock.calls[0];
    expect(sql).toContain('r.idUtilizador = ?');
    expect(sql).toContain('BETWEEN ? AND ?');
    expect(sql).toContain('ORDER BY r.dataUso DESC');
    expect(params).toEqual([7, '2026-12-07', '2026-12-13']);
    expect(pool.execute.mock.calls[1][1]).toEqual([131, 130]);

    expect(registos.map((r) => r.idRegistoUso)).toEqual([131, 130]);
    expect(registos[0]).toMatchObject({ dataUso: '2026-12-10', condicaoMeteo: null, temperatura: null });
    expect(registos[0].pecas).toEqual([{ idPeca: 44, foto: null, estadoFoto: 'pendente', eliminada: false }]);
    expect(registos[1].pecas).toEqual([{ idPeca: 42, foto: 'pecas/7/42.jpg', estadoFoto: 'processada', eliminada: true }]);
  });

  it('sem registos no período: [] e não procura peças', async () => {
    const pool = { execute: vi.fn(async () => [[]]) };
    expect(await criarRepositorioRegistosUso(pool).listar(7, { desde: '2026-12-07', ate: '2026-12-13' })).toEqual([]);
    expect(pool.execute).toHaveBeenCalledTimes(1);
  });
});

describe('Wardrobe SAPI: validação do GET /wear-logs', () => {
  it('aceita idUtilizador, from e to', () => {
    expect(validarRegistosUsoListar({ idUtilizador: '7', from: '2026-12-07', to: '2026-12-13' })).toEqual({
      idUtilizador: 7,
      desde: '2026-12-07',
      ate: '2026-12-13',
    });
  });

  it('422 sem datas, com datas inválidas ou com from depois de to', () => {
    expect(() => validarRegistosUsoListar({ idUtilizador: '7' })).toThrow();
    expect(() => validarRegistosUsoListar({ idUtilizador: '7', from: '2026-02-30', to: '2026-03-01' })).toThrow();
    expect(() => validarRegistosUsoListar({ idUtilizador: '7', from: '2026-12-13', to: '2026-12-07' })).toThrow();
    expect(() => validarRegistosUsoListar({ idUtilizador: 'x', from: '2026-12-07', to: '2026-12-13' })).toThrow();
  });
});

describe('Wardrobe SAPI: GET /wear-logs (HIS-02)', () => {
  function montar(listar) {
    const registosUso = { listar: vi.fn(listar) };
    const app = criarApp({ logger, chaveInterna: CHAVE, registosUso, fotos: criarFotosSemArmazenamento() });
    const pedir = (query) => request(app).get(`/api/v1/wear-logs?${query}`).set('X-Internal-Api-Key', CHAVE);
    return { registosUso, pedir };
  }

  it('200 com a lista de RegistoUso e as peças no formato PecaNoConjunto', async () => {
    const { pedir, registosUso } = montar(async () => [REGISTO]);
    const res = await pedir('idUtilizador=7&from=2026-12-07&to=2026-12-13');

    expect(res.status).toBe(200);
    expect(res.body).toEqual([
      {
        ...REGISTO,
        pecas: [
          { idPeca: 42, eliminada: false, miniaturaUrl: null },
          { idPeca: 45, eliminada: false, miniaturaUrl: null },
        ],
      },
    ]);
    expect(registosUso.listar).toHaveBeenCalledWith(7, { desde: '2026-12-07', ate: '2026-12-13' });
  });

  it('sem registos: 200 com []', async () => {
    const { pedir } = montar(async () => []);
    const res = await pedir('idUtilizador=7&from=2026-12-07&to=2026-12-13');
    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });

  it('422 sem o período, sem chamar o repositório', async () => {
    const { pedir, registosUso } = montar(async () => []);
    const res = await pedir('idUtilizador=7');
    expect(res.status).toBe(422);
    expect(registosUso.listar).not.toHaveBeenCalled();
  });
});


describe('Wardrobe SAPI: estatísticas de uso (HIS-03)', () => {
  const uso = (idPeca, nome, vezes) => ({ idPeca, nome, foto: null, estadoFoto: 'pendente', vezes });

  it('contarUsosPecas: só peças do utilizador não eliminadas, a contar os registos desde a data', async () => {
    const pool = {
      execute: vi.fn(async () => [[{ idPeca: 42, nome: 'Casaco', foto: 'pecas/7/42.jpg', estadoFoto: 'processada', vezes: 3 }]]),
    };
    const usos = await criarRepositorioRegistosUso(pool).contarUsosPecas(7, '2026-11-10');

    const [sql, params] = pool.execute.mock.calls[0];
    expect(sql).toContain('LEFT JOIN RegistoUsoPeca');
    expect(sql).toContain('r.dataUso >= ?');
    expect(sql).toContain('p.eliminadaData IS NULL');
    expect(params).toEqual([7, '2026-11-10', 7]);
    expect(usos).toEqual([{ idPeca: 42, nome: 'Casaco', foto: 'pecas/7/42.jpg', estadoFoto: 'processada', vezes: 3 }]);
  });

  it('contarUsosPecas sem data: conta todos os registos', async () => {
    const pool = { execute: vi.fn(async () => [[]]) };
    await criarRepositorioRegistosUso(pool).contarUsosPecas(7, null);
    const [sql, params] = pool.execute.mock.calls[0];
    expect(sql).not.toContain('dataUso');
    expect(params).toEqual([7, 7]);
  });

  it('ordenarUsos: mais usadas só com usos, menos usadas com as restantes (incluindo 0), sem repetir peças', () => {
    const usos = [uso(1, 'A', 0), uso(2, 'B', 4), uso(3, 'C', 1), uso(4, 'D', 4), uso(5, 'E', 0)];
    const { maisUsadas, menosUsadas } = ordenarUsos(usos, 2);
    expect(maisUsadas.map((u) => u.idPeca)).toEqual([2, 4]);
    expect(menosUsadas.map((u) => u.idPeca)).toEqual([1, 5]);
  });

  it('ordenarUsos com poucas peças: nenhuma aparece nas duas listas', () => {
    const { maisUsadas, menosUsadas } = ordenarUsos([uso(1, 'A', 2), uso(2, 'B', 1)]);
    expect(maisUsadas.map((u) => u.idPeca)).toEqual([1, 2]);
    expect(menosUsadas).toEqual([]);
  });

  it('validarAgregadosUso: from opcional; 422 com idUtilizador ou data inválidos', () => {
    expect(validarAgregadosUso({ idUtilizador: '7', from: '2026-11-10' })).toEqual({ idUtilizador: 7, desde: '2026-11-10' });
    expect(validarAgregadosUso({ idUtilizador: '7' })).toEqual({ idUtilizador: 7, desde: null });
    expect(() => validarAgregadosUso({ idUtilizador: '7', from: '2026-02-30' })).toThrow();
    expect(() => validarAgregadosUso({ idUtilizador: '0' })).toThrow();
  });

  it('GET /wear-logs/aggregates: 200 com AgregadoUso (peça com idPeca, nome e miniaturaUrl, e vezes)', async () => {
    const registosUso = {
      contarUsosPecas: vi.fn(async () => [uso(42, 'Casaco', 3), uso(43, 'Camisola', 0), uso(44, 'T-shirt', 1)]),
    };
    const app = criarApp({ logger, chaveInterna: CHAVE, registosUso, fotos: criarFotosSemArmazenamento() });
    const res = await request(app)
      .get('/api/v1/wear-logs/aggregates?idUtilizador=7&from=2026-11-10')
      .set('X-Internal-Api-Key', CHAVE);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      maisUsadas: [
        { peca: { idPeca: 42, nome: 'Casaco', miniaturaUrl: null }, vezes: 3 },
        { peca: { idPeca: 44, nome: 'T-shirt', miniaturaUrl: null }, vezes: 1 },
      ],
      menosUsadas: [{ peca: { idPeca: 43, nome: 'Camisola', miniaturaUrl: null }, vezes: 0 }],
    });
    expect(registosUso.contarUsosPecas).toHaveBeenCalledWith(7, '2026-11-10');
  });

  it('GET /wear-logs/aggregates: 422 com from inválido, sem chamar o repositório', async () => {
    const registosUso = { contarUsosPecas: vi.fn() };
    const app = criarApp({ logger, chaveInterna: CHAVE, registosUso, fotos: criarFotosSemArmazenamento() });
    const res = await request(app)
      .get('/api/v1/wear-logs/aggregates?idUtilizador=7&from=ontem')
      .set('X-Internal-Api-Key', CHAVE);
    expect(res.status).toBe(422);
    expect(registosUso.contarUsosPecas).not.toHaveBeenCalled();
  });
});
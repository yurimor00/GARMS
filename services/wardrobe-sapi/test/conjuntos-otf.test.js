import { describe, expect, it, vi } from 'vitest';
import pino from 'pino';
import request from 'supertest';
import { criarApp } from '../src/app.js';
import { criarRepositorioConjuntos } from '../src/conjuntos.js';
import { SQL_CONTA_PARTILHADA, SQL_ELIMINACAO_PENDENTE } from '../src/contaAtivaTransacao.js';

const CHAVE = 'chave-teste-sapi';
const logger = pino({ level: 'silent' });

function criarPoolFake(estadoInicial = {}) {
  const conjuntos = estadoInicial.conjuntos ?? [];
  const conjuntoPecas = estadoInicial.conjuntoPecas ?? [];
  const pecas = estadoInicial.pecas ?? [];
  const registosUso = estadoInicial.registosUso ?? [];
  const utilizadoresAtivos = new Set(estadoInicial.utilizadoresAtivos ?? conjuntos.map((c) => Number(c.idUtilizador)));
  const eliminacoesPendentes = new Set(estadoInicial.eliminacoesPendentes ?? []);

  let proximoId = estadoInicial.proximoId ?? 100;
  let commitChamado = false;
  let rollbackChamado = false;

  const executor = async (sql, params = []) => {
    const q = sql.trim();

    // SCRUM-49: simular as duas leituras do bloqueio de conta, antes de qualquer escrita.
    // O guard usa exatamente estes SQL dentro da mesma transacao.
    if (q === SQL_CONTA_PARTILHADA) {
      const idUtilizador = Number(params[0]);
      return [utilizadoresAtivos.has(idUtilizador) ? [{ idUtilizador }] : []];
    }
    if (q === SQL_ELIMINACAO_PENDENTE) {
      const idUtilizador = Number(params[0]);
      return [eliminacoesPendentes.has(idUtilizador) ? [{ idUtilizador }] : []];
    }

    if (q.startsWith('SELECT COUNT(*) AS total FROM Conjunto c')) {
      const filtrados = filtrarConjuntos(conjuntos, q, params);
      return [[{ total: filtrados.length }]];
    }

    if (q.startsWith('SELECT c.idConjunto') && q.includes('FROM Conjunto c WHERE c.idConjunto = ? AND c.idUtilizador = ?')) {
      const [idConjunto, idUtilizador] = params;
      const c = conjuntos.find((item) => item.idConjunto === Number(idConjunto) && item.idUtilizador === Number(idUtilizador));
      if (!c) return [[]];
      const usos = registosUso.filter((r) => r.idConjunto === c.idConjunto).length;
      return [[{ ...c, usos }]];
    }

    if (q.startsWith('SELECT c.idConjunto') && q.includes('FROM Conjunto c WHERE')) {
      const filtrados = filtrarConjuntos(conjuntos, q, params).sort((a, b) => b.idConjunto - a.idConjunto);
      const matchLimit = q.match(/LIMIT\s+(\d+)\s+OFFSET\s+(\d+)/i);
      const hasParamLimit = /\bLIMIT\s+\?\s+OFFSET\s+\?/i.test(q);
      const limite = matchLimit ? Number(matchLimit[1]) : (hasParamLimit ? Number(params[params.length - 2]) : filtrados.length);
      const offset = matchLimit ? Number(matchLimit[2]) : (hasParamLimit ? Number(params[params.length - 1]) : 0);
      const pagina = filtrados.slice(offset, offset + limite).map((c) => ({
        ...c,
        usos: registosUso.filter((r) => r.idConjunto === c.idConjunto).length,
      }));
      return [pagina];
    }

    if (q.startsWith('SELECT cp.idConjunto')) {
      const ids = params.map(Number);
      const linhas = conjuntoPecas
        .filter((cp) => ids.includes(cp.idConjunto))
        .sort((a, b) => a.idPeca - b.idPeca)
        .map((cp) => {
          const p = pecas.find((item) => item.idPeca === cp.idPeca);
          return {
            idConjunto: cp.idConjunto,
            idPeca: cp.idPeca,
            foto: p?.foto ?? null,
            estadoFoto: p?.estadoFoto ?? 'processada',
            eliminadaData: p?.eliminadaData ?? null,
          };
        });
      return [linhas];
    }

    if (q.startsWith('SELECT idConjunto FROM Conjunto WHERE idConjunto = ? AND idUtilizador = ?')) {
      const [idConjunto, idUtilizador] = params;
      const existe = conjuntos.some((c) => c.idConjunto === Number(idConjunto) && c.idUtilizador === Number(idUtilizador));
      return [existe ? [{ idConjunto: Number(idConjunto) }] : []];
    }

    if (q.startsWith('INSERT INTO Conjunto ')) {
      const [idUtilizador, nome, codigoEstilo] = params;
      const novo = {
        idConjunto: proximoId++,
        idUtilizador: Number(idUtilizador),
        nome,
        codigoEstilo: codigoEstilo ?? null,
        conjuntoFavorito: 0,
      };
      conjuntos.push(novo);
      return [{ insertId: novo.idConjunto }];
    }

    if (q.startsWith('INSERT INTO ConjuntoPeca ')) {
      for (let i = 0; i < params.length; i += 2) {
        conjuntoPecas.push({ idConjunto: Number(params[i]), idPeca: Number(params[i + 1]) });
      }
      return [{ affectedRows: params.length / 2 }];
    }

    if (q.startsWith('UPDATE Conjunto SET ')) {
      const idConjunto = Number(params[params.length - 2]);
      const idUtilizador = Number(params[params.length - 1]);
      const alvo = conjuntos.find((c) => c.idConjunto === idConjunto && c.idUtilizador === idUtilizador);
      if (!alvo) return [{ affectedRows: 0 }];

      const atribuicoes = q.slice('UPDATE Conjunto SET '.length, q.indexOf(' WHERE ')).split(',').map((s) => s.trim());
      atribuicoes.forEach((expr, idx) => {
        if (expr.startsWith('nome =')) alvo.nome = params[idx];
        if (expr.startsWith('codigoEstilo =')) alvo.codigoEstilo = params[idx];
        if (expr.startsWith('conjuntoFavorito =')) alvo.conjuntoFavorito = Number(params[idx]);
      });
      return [{ affectedRows: 1 }];
    }

    if (q.startsWith('DELETE FROM ConjuntoPeca WHERE idConjunto = ?')) {
      const idConjunto = Number(params[0]);
      for (let i = conjuntoPecas.length - 1; i >= 0; i--) {
        if (conjuntoPecas[i].idConjunto === idConjunto) conjuntoPecas.splice(i, 1);
      }
      return [{ affectedRows: 1 }];
    }

    if (q.startsWith('DELETE FROM Conjunto WHERE idConjunto = ? AND idUtilizador = ?')) {
      const idConjunto = Number(params[0]);
      const idUtilizador = Number(params[1]);
      const idx = conjuntos.findIndex((c) => c.idConjunto === idConjunto && c.idUtilizador === idUtilizador);
      if (idx === -1) return [{ affectedRows: 0 }];
      conjuntos.splice(idx, 1);
      return [{ affectedRows: 1 }];
    }

    throw new Error(`SQL não suportado no fake: ${q}`);
  };

  function filtrarConjuntos(lista, sql, params) {
    let idx = 0;
    const idUtilizador = Number(params[idx++]);
    let estilo;
    let favorito;
    if (sql.includes('c.codigoEstilo = ?')) estilo = params[idx++];
    if (sql.includes('c.conjuntoFavorito = ?')) favorito = Number(params[idx++]);

    return lista.filter((c) => {
      if (c.idUtilizador !== idUtilizador) return false;
      if (estilo !== undefined && c.codigoEstilo !== estilo) return false;
      if (favorito !== undefined && Number(c.conjuntoFavorito) !== favorito) return false;
      return true;
    });
  }

  const ligacao = {
    execute: vi.fn(executor),
    beginTransaction: vi.fn(async () => {
      commitChamado = false;
      rollbackChamado = false;
    }),
    commit: vi.fn(async () => {
      commitChamado = true;
    }),
    rollback: vi.fn(async () => {
      rollbackChamado = true;
    }),
    release: vi.fn(),
  };

  return {
    pool: {
      execute: vi.fn(executor),
      getConnection: vi.fn(async () => ligacao),
    },
    ligacao,
    estado: () => ({ commitChamado, rollbackChamado }),
  };
}

function montarApp(estadoInicial) {
  const fake = criarPoolFake(estadoInicial);
  const app = criarApp({
    logger,
    chaveInterna: CHAVE,
    catalogo: { obter: vi.fn() },
    pecas: {},
    fotos: { assinar: vi.fn(async () => new Map()) },
    conjuntos: criarRepositorioConjuntos(fake.pool),
    contadores: { obter: vi.fn() },
  });
  return { app, fake };
}

describe('Wardrobe SAPI — Conjuntos (OTF-01 a OTF-06)', () => {
  it('OTF-01: lista paginada do utilizador com filtros e cabeçalho X-Total-Count', async () => {
    const { app } = montarApp({
      conjuntos: [
        { idConjunto: 1, idUtilizador: 7, nome: 'A', codigoEstilo: 'casual', conjuntoFavorito: 1 },
        { idConjunto: 2, idUtilizador: 7, nome: 'B', codigoEstilo: 'casual', conjuntoFavorito: 1 },
        { idConjunto: 3, idUtilizador: 7, nome: 'C', codigoEstilo: 'casual', conjuntoFavorito: 0 },
        { idConjunto: 4, idUtilizador: 8, nome: 'Outro', codigoEstilo: 'casual', conjuntoFavorito: 1 },
      ],
      conjuntoPecas: [
        { idConjunto: 1, idPeca: 10 },
        { idConjunto: 1, idPeca: 11 },
        { idConjunto: 2, idPeca: 12 },
        { idConjunto: 2, idPeca: 13 },
      ],
      pecas: [
        { idPeca: 10, foto: 'pecas/7/10.jpg', estadoFoto: 'processada', eliminadaData: null },
        { idPeca: 11, foto: 'pecas/7/11.jpg', estadoFoto: 'processada', eliminadaData: '2026-11-01T10:00:00Z' },
        { idConjunto: 12, foto: null, estadoFoto: 'processada', eliminadaData: null },
        { idPeca: 12, foto: null, estadoFoto: 'processada', eliminadaData: null },
        { idPeca: 13, foto: null, estadoFoto: 'processada', eliminadaData: null },
      ],
    });

    const res = await request(app)
      .get('/api/v1/outfits?idUtilizador=7&codigoEstilo=casual&conjuntoFavorito=true&page=1&size=1')
      .set('X-Internal-Api-Key', CHAVE);

    expect(res.status).toBe(200);
    expect(res.headers['x-total-count']).toBe('2');
    expect(res.body.items).toHaveLength(1);
    expect(res.body.items[0].idConjunto).toBe(2);
    expect(res.body.items[0].conjuntoFavorito).toBe(true);
  });

  it('OTF-02: devolve 404 quando conjunto pertence a outro utilizador e marca peças eliminadas', async () => {
    const { app } = montarApp({
      conjuntos: [
        { idConjunto: 9, idUtilizador: 7, nome: 'Conjunto 9', codigoEstilo: 'minimalista', conjuntoFavorito: 0 },
      ],
      conjuntoPecas: [
        { idConjunto: 9, idPeca: 1 },
        { idConjunto: 9, idPeca: 2 },
      ],
      pecas: [
        { idPeca: 1, foto: null, estadoFoto: 'processada', eliminadaData: null },
        { idPeca: 2, foto: null, estadoFoto: 'processada', eliminadaData: '2026-11-10T10:00:00Z' },
      ],
    });

    const outroDono = await request(app)
      .get('/api/v1/outfits/9?idUtilizador=99')
      .set('X-Internal-Api-Key', CHAVE);
    expect(outroDono.status).toBe(404);

    const ok = await request(app)
      .get('/api/v1/outfits/9?idUtilizador=7')
      .set('X-Internal-Api-Key', CHAVE);
    expect(ok.status).toBe(200);
    expect(ok.body.pecas).toEqual([
      { idPeca: 1, miniaturaUrl: null, eliminada: false },
      { idPeca: 2, miniaturaUrl: null, eliminada: true },
    ]);
  });

  it('OTF-04 / OTF-06: atualiza conjuntoFavorito e peças numa transação com commit antes da leitura final', async () => {
    const { app, fake } = montarApp({
      conjuntos: [
        { idConjunto: 9, idUtilizador: 7, nome: 'Antigo', codigoEstilo: 'casual', conjuntoFavorito: 0 },
      ],
      conjuntoPecas: [
        { idConjunto: 9, idPeca: 1 },
        { idConjunto: 9, idPeca: 2 },
      ],
      pecas: [
        { idPeca: 1, foto: null, estadoFoto: 'processada', eliminadaData: null },
        { idPeca: 2, foto: null, estadoFoto: 'processada', eliminadaData: null },
        { idPeca: 3, foto: null, estadoFoto: 'processada', eliminadaData: null },
      ],
    });

    const res = await request(app)
      .patch('/api/v1/outfits/9?idUtilizador=7')
      .set('X-Internal-Api-Key', CHAVE)
      .send({ conjuntoFavorito: true, pecas: [1, 3] });

    expect(res.status).toBe(200);
    expect(res.body.conjuntoFavorito).toBe(true);
    expect(res.body.pecas.map((p) => p.idPeca)).toEqual([1, 3]);
    expect(fake.estado().commitChamado).toBe(true);
  });
});

// Testes dos contadores do utilizador (passo 4 do SCRUM-119, GET /stats).
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { criarLogger } from '@garms/common';
import { criarApp } from '../src/app.js';
import { criarRepositorioContadores } from '../src/contadores.js';

const logger = criarLogger({ servico: 'wardrobe-sapi', nivel: 'silent' });
const CHAVE = 'chave-de-teste';

describe('Wardrobe SAPI: repositório dos contadores', () => {
  it('uma só consulta, com o idUtilizador em todas as subconsultas e sem contar peças eliminadas', async () => {
    // COUNT(*) pode chegar como texto (BIGINT): o repositório converte para número
    const pool = {
      execute: vi.fn(async () => [[{ pecas: '34', conjuntos: 9, usos: 51, pecasFavoritas: 6, conjuntosFavoritos: 2 }]]),
    };
    const contadores = await criarRepositorioContadores(pool).obter(7);

    expect(contadores).toEqual({ pecas: 34, conjuntos: 9, usos: 51, favoritos: { pecas: 6, conjuntos: 2 } });
    expect(pool.execute).toHaveBeenCalledTimes(1);
    const [sql, params] = pool.execute.mock.calls[0];
    expect(params).toEqual([7, 7, 7, 7, 7]);
    expect(sql.match(/idUtilizador = \?/g)).toHaveLength(5);
    expect(sql.match(/FROM Peca WHERE idUtilizador = \? AND eliminadaData IS NULL/g)).toHaveLength(2);
  });
});

describe('GET /stats', () => {
  function montar(obter) {
    const contadores = { obter: vi.fn(obter) };
    const app = criarApp({ logger, chaveInterna: CHAVE, contadores });
    return { contadores, pedir: (caminho) => request(app).get(`/api/v1${caminho}`).set('X-Internal-Api-Key', CHAVE) };
  }

  it('200 com os ContadoresUtilizador do contrato', async () => {
    const valores = { pecas: 34, conjuntos: 9, usos: 51, favoritos: { pecas: 6, conjuntos: 2 } };
    const { pedir, contadores } = montar(async () => valores);
    const res = await pedir('/stats?idUtilizador=7');
    expect(res.status).toBe(200);
    expect(res.body).toEqual(valores);
    expect(contadores.obter).toHaveBeenCalledWith(7);
  });

  it('utilizador sem nada: tudo a zero (não é 404)', async () => {
    const zeros = { pecas: 0, conjuntos: 0, usos: 0, favoritos: { pecas: 0, conjuntos: 0 } };
    const res = await montar(async () => zeros).pedir('/stats?idUtilizador=99');
    expect(res.status).toBe(200);
    expect(res.body).toEqual(zeros);
  });

  it('422 sem idUtilizador', async () => {
    const { pedir, contadores } = montar(async () => ({}));
    const res = await pedir('/stats');
    expect(res.status).toBe(422);
    expect(res.body.campos).toEqual([{ campo: 'idUtilizador', erro: 'tem de ser um inteiro maior ou igual a 1' }]);
    expect(contadores.obter).not.toHaveBeenCalled();
  });
});

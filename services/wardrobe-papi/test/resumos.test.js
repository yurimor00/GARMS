// Testes dos resumos (passo 4 do SCRUM-121), com uma Wardrobe SAPI falsa.
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { criarLogger, servicoIndisponivel } from '@garms/common';
import { criarApp } from '../src/app.js';

const logger = criarLogger({ servico: 'wardrobe-papi', nivel: 'silent' });
const CHAVE = 'chave-de-teste';
const STATS = { pecas: 34, conjuntos: 9, usos: 51, favoritos: { pecas: 6, conjuntos: 2 } };

function montar(contadores = async () => STATS) {
  const wardrobeSapi = { contadores: vi.fn(contadores) };
  const app = criarApp({ logger, chaveInterna: CHAVE, wardrobeSapi, eventos: { publicarSemFalhar: vi.fn() } });
  const pedir = (caminho, idUtilizador = '7') =>
    request(app).get(`/api/v1${caminho}`).set('X-Internal-Api-Key', CHAVE).set('X-User-Id', idUtilizador);
  return { wardrobeSapi, pedir };
}

describe('GET /summary (ACC-04)', () => {
  it('200 com { pecas, conjuntos, usos } do utilizador do X-User-Id', async () => {
    const { pedir, wardrobeSapi } = montar();
    const res = await pedir('/summary', '7');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ pecas: 34, conjuntos: 9, usos: 51 });
    expect(wardrobeSapi.contadores).toHaveBeenCalledWith(7);
  });

  it('503 SERVICO_INDISPONIVEL se a Wardrobe SAPI falhar (a EAPI põe os contadores a null)', async () => {
    const res = await montar(async () => {
      throw servicoIndisponivel();
    }).pedir('/summary');
    expect(res.status).toBe(503);
    expect(res.body.codigo).toBe('SERVICO_INDISPONIVEL');
  });
});

describe('GET /favourites/summary (PER-04)', () => {
  it('200 com { pecas, conjuntos } favoritos', async () => {
    const { pedir, wardrobeSapi } = montar();
    const res = await pedir('/favourites/summary', '8');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ pecas: 6, conjuntos: 2 });
    expect(wardrobeSapi.contadores).toHaveBeenCalledWith(8);
  });
});

describe('GET /export (PER-07)', () => {
  const EXPORTACAO = { pecas: [{ idPeca: 42 }], conjuntos: [], historico: [], eventos: [] };

  it('200 com a ExportacaoGuardaRoupa da Wardrobe SAPI, do utilizador do X-User-Id', async () => {
    const wardrobeSapi = { exportar: vi.fn(async () => EXPORTACAO) };
    const app = criarApp({ logger, chaveInterna: CHAVE, wardrobeSapi, eventos: { publicarSemFalhar: vi.fn() } });
    const res = await request(app).get('/api/v1/export').set('X-Internal-Api-Key', CHAVE).set('X-User-Id', '7');
    expect(res.status).toBe(200);
    expect(res.body).toEqual(EXPORTACAO);
    expect(wardrobeSapi.exportar).toHaveBeenCalledWith(7);
  });

  it('503 se a Wardrobe SAPI falhar', async () => {
    const wardrobeSapi = { exportar: vi.fn(async () => Promise.reject(servicoIndisponivel())) };
    const app = criarApp({ logger, chaveInterna: CHAVE, wardrobeSapi, eventos: { publicarSemFalhar: vi.fn() } });
    const res = await request(app).get('/api/v1/export').set('X-Internal-Api-Key', CHAVE).set('X-User-Id', '7');
    expect(res.status).toBe(503);
  });
});
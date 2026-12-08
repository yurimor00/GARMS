// Testes da leitura das preferências (GET /users/{id}/preferences), usada pela exportação (SCRUM-98)
// e pelo perfil. Rota com um repositório falso (sem MySQL) e o repositório com um pool falso.
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { criarLogger } from '@garms/common';
import { criarApp } from '../src/app.js';
import { criarRepositorioUtilizadores } from '../src/utilizadores.js';

const logger = criarLogger({ servico: 'user-sapi', nivel: 'silent' });
const CHAVE = 'chave-de-teste';

const PREFERENCIAS = {
  estilos: ['casual', 'minimalista'],
  priorizarFavorito: true,
  evitarRepeticao: true,
  aprenderComUso: false,
  localizacaoAtiva: false,
  cidade: 'Ponta Delgada',
  latitude: null,
  longitude: null,
  notificacoesAtivas: true,
};

function montar(obterPreferencias) {
  const utilizadores = { obterPreferencias: vi.fn(obterPreferencias) };
  const app = criarApp({ logger, chaveInterna: CHAVE, utilizadores });
  const pedir = (caminho) => request(app).get(`/api/v1${caminho}`).set('X-Internal-Api-Key', CHAVE);
  return { utilizadores, pedir };
}

describe('GET /users/{id}/preferences', () => {
  it('200 com PreferenciasUtilizador', async () => {
    const { pedir, utilizadores } = montar(async () => PREFERENCIAS);
    const res = await pedir('/users/7/preferences');
    expect(res.status).toBe(200);
    expect(res.body).toEqual(PREFERENCIAS);
    expect(utilizadores.obterPreferencias).toHaveBeenCalledWith(7);
  });

  it('404 quando o utilizador não existe; 422 com id inválido (não chega à BD)', async () => {
    const { pedir, utilizadores } = montar(async () => null);
    expect((await pedir('/users/7/preferences')).status).toBe(404);
    expect((await pedir('/users/abc/preferences')).status).toBe(422);
    expect(utilizadores.obterPreferencias).toHaveBeenCalledTimes(1);
  });
});

describe('User SAPI: repositório (obterPreferencias)', () => {
  it('TINYINT → boolean e estilos pela ordem em que foram guardados', async () => {
    const linha = {
      localizacaoAtiva: 1,
      cidade: null,
      latitude: 37.74,
      longitude: -25.67,
      notificacoesAtivas: 0,
      priorizarFavorito: 1,
      evitarRepeticao: 0,
      aprenderComUso: 1,
    };
    const pool = { execute: vi.fn().mockResolvedValueOnce([[linha]]).mockResolvedValueOnce([[{ estilo: 'boho' }]]) };
    expect(await criarRepositorioUtilizadores(pool).obterPreferencias(7)).toEqual({
      estilos: ['boho'],
      priorizarFavorito: true,
      evitarRepeticao: false,
      aprenderComUso: true,
      localizacaoAtiva: true,
      cidade: null,
      latitude: 37.74,
      longitude: -25.67,
      notificacoesAtivas: false,
    });
    for (const [, params] of pool.execute.mock.calls) expect(params).toEqual([7]);
  });

  it('null quando não há linha (sem ler os estilos)', async () => {
    const pool = { execute: vi.fn(async () => [[]]) };
    expect(await criarRepositorioUtilizadores(pool).obterPreferencias(7)).toBeNull();
    expect(pool.execute).toHaveBeenCalledTimes(1);
  });
});
// Rotas /me da Account PAPI pela app inteira (supertest), com uma User SAPI falsa.
// Por agora só GET /me/preferences (usada pela exportação, SCRUM-98, e pelo perfil).
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { criarLogger, servicoIndisponivel } from '@garms/common';
import { criarApp } from '../src/app.js';
import { utilizador } from './utils.js';

const logger = criarLogger({ servico: 'account-papi', nivel: 'silent' });
const CHAVE = 'chave-de-teste';

const PREFERENCIAS = {
  estilos: ['casual'],
  priorizarFavorito: true,
  evitarRepeticao: true,
  aprenderComUso: true,
  localizacaoAtiva: false,
  cidade: 'Ponta Delgada',
  latitude: null,
  longitude: null,
  notificacoesAtivas: false,
};

function montar(obterPreferencias = async (id) => (id === 7 ? PREFERENCIAS : null)) {
  const userSapi = {
    obterPreferencias: vi.fn(obterPreferencias),
    obterPorId: vi.fn(async () => utilizador(7, 'google-oauth2|123')),
  };
  const app = criarApp({ logger, chaveInterna: CHAVE, userSapi });
  const pedir = (caminho, idUtilizador = '7') => {
    const pedido = request(app).get(`/api/v1${caminho}`).set('X-Internal-Api-Key', CHAVE);
    return idUtilizador === null ? pedido : pedido.set('X-User-Id', idUtilizador);
  };
  return { pedir, userSapi };
}

describe('GET /me/preferences (PER-04, PER-07)', () => {
  it('200 com PreferenciasUtilizador do utilizador do X-User-Id', async () => {
    const { pedir, userSapi } = montar();
    const res = await pedir('/me/preferences');
    expect(res.status).toBe(200);
    expect(res.body).toEqual(PREFERENCIAS);
    expect(userSapi.obterPreferencias).toHaveBeenCalledWith(7);
  });

  it('404 quando a conta já não existe', async () => {
    expect((await montar().pedir('/me/preferences', '99')).status).toBe(404);
  });

  it('422 sem X-User-Id ou com um valor que não é inteiro ≥ 1 (não chama a User SAPI)', async () => {
    const { pedir, userSapi } = montar();
    for (const id of [null, 'abc', '0']) {
      const res = await pedir('/me/preferences', id);
      expect(res.status).toBe(422);
      expect(res.body.campos[0].campo).toBe('X-User-Id');
    }
    expect(userSapi.obterPreferencias).not.toHaveBeenCalled();
  });

  it('503 quando a User SAPI não responde', async () => {
    const res = await montar(async () => Promise.reject(servicoIndisponivel())).pedir('/me/preferences');
    expect(res.status).toBe(503);
  });

  it('as rotas /accounts continuam sem X-User-Id', async () => {
    expect((await montar().pedir('/accounts/7', null)).status).toBe(200);
  });
});
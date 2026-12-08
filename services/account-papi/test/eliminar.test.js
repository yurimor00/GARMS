// SCRUM-99 (PER-08): DELETE /me da Account PAPI pela app inteira (supertest), com uma User SAPI falsa em
// memória, um Auth0 falso e um RabbitMQ falso. Ordem do contrato: GET /users/{id} → Auth0 → DELETE /users/{id}.
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { criarLogger, servicoIndisponivel } from '@garms/common';
import { criarApp } from '../src/app.js';
import { authIndisponivel } from '../src/auth0.js';
import { userSapiFalsa, utilizador } from './utils.js';

const logger = criarLogger({ servico: 'account-papi', nivel: 'silent' });
const CHAVE = 'chave-de-teste';

function montar({
  userSapi = userSapiFalsa([utilizador(7, 'auth0|sara'), utilizador(8, 'auth0|outra')]),
  auth0 = { configurado: true, eliminarUtilizador: vi.fn(async () => {}) },
  eventos = { publicarSemFalhar: vi.fn(async () => ({ eventId: 'e1' })) },
  idUtilizador = '7',
} = {}) {
  const app = criarApp({ logger, chaveInterna: CHAVE, userSapi, eventos, auth0 });
  const pedir = () => {
    const r = request(app).delete('/api/v1/me').set('X-Internal-Api-Key', CHAVE);
    return idUtilizador === null ? r : r.set('X-User-Id', idUtilizador);
  };
  return { userSapi, auth0, eventos, pedir };
}

describe('DELETE /me (PER-08)', () => {
  it('204: apaga no Auth0 (com o authSub), depois na User SAPI, e publica user.deleted', async () => {
    const { pedir, userSapi, auth0, eventos } = montar();
    const res = await pedir();

    expect(res.status).toBe(204);
    expect(res.text).toBe('');
    expect(auth0.eliminarUtilizador).toHaveBeenCalledWith('auth0|sara');
    expect(userSapi.chamadas).toEqual([
      ['obterPorId', 7],
      ['eliminar', 7],
    ]);
    expect(eventos.publicarSemFalhar).toHaveBeenCalledWith('user.deleted', { idUtilizador: 7, data: {} });
    // Só a conta de quem fez o pedido
    expect(userSapi.utilizadores.map((u) => u.idUtilizador)).toEqual([8]);
  });

  it('o Auth0 é apagado antes da User SAPI', async () => {
    const ordem = [];
    const userSapi = userSapiFalsa([utilizador(7, 'auth0|sara')]);
    const eliminar = userSapi.eliminar;
    userSapi.eliminar = async (id) => {
      ordem.push('user-sapi');
      return eliminar(id);
    };
    const auth0 = { configurado: true, eliminarUtilizador: vi.fn(async () => ordem.push('auth0')) };
    await montar({ userSapi, auth0 }).pedir();
    expect(ordem).toEqual(['auth0', 'user-sapi']);
  });

  it('502 AUTH_INDISPONIVEL se o Auth0 falhar: nada é apagado nem publicado', async () => {
    const auth0 = {
      configurado: true,
      eliminarUtilizador: vi.fn(async () => {
        throw authIndisponivel('Auth0 respondeu 500');
      }),
    };
    const { pedir, userSapi, eventos } = montar({ auth0 });
    const res = await pedir();

    expect(res.status).toBe(502);
    expect(res.body).toEqual({ codigo: 'AUTH_INDISPONIVEL', mensagem: 'Não foi possível eliminar a conta. Tente daqui a pouco.' });
    expect(userSapi.chamadas).toEqual([['obterPorId', 7]]);
    expect(userSapi.utilizadores).toHaveLength(2);
    expect(eventos.publicarSemFalhar).not.toHaveBeenCalled();
  });

  it('404 se a conta já não existir, sem chamar o Auth0', async () => {
    const { pedir, auth0 } = montar({ idUtilizador: '99' });
    const res = await pedir();
    expect(res.status).toBe(404);
    expect(auth0.eliminarUtilizador).not.toHaveBeenCalled();
  });

  it('204 mesmo que a User SAPI já não tenha a linha (outro pedido apagou entretanto)', async () => {
    const userSapi = userSapiFalsa([utilizador(7, 'auth0|sara')]);
    userSapi.eliminar = vi.fn(async () => false);
    const res = await montar({ userSapi }).pedir();
    expect(res.status).toBe(204);
  });

  it('204 mesmo que o RabbitMQ falhe (publicarSemFalhar devolve null)', async () => {
    const eventos = { publicarSemFalhar: vi.fn(async () => null) };
    const res = await montar({ eventos }).pedir();
    expect(res.status).toBe(204);
  });

  it('503 se a User SAPI não responder', async () => {
    const userSapi = {
      obterPorId: async () => {
        throw servicoIndisponivel();
      },
    };
    const { pedir, auth0 } = montar({ userSapi });
    const res = await pedir();
    expect(res.status).toBe(503);
    expect(auth0.eliminarUtilizador).not.toHaveBeenCalled();
  });

  it('422 sem X-User-Id, sem apagar nada', async () => {
    const { pedir, userSapi, auth0 } = montar({ idUtilizador: null });
    const res = await pedir();
    expect(res.status).toBe(422);
    expect(userSapi.chamadas).toEqual([]);
    expect(auth0.eliminarUtilizador).not.toHaveBeenCalled();
  });

  it('sem credenciais do Auth0 (cliente por omissão): 502 e nada apagado', async () => {
    const userSapi = userSapiFalsa([utilizador(7, 'auth0|sara')]);
    const eventos = { publicarSemFalhar: vi.fn() };
    const app = criarApp({ logger, chaveInterna: CHAVE, userSapi, eventos });
    const res = await request(app).delete('/api/v1/me').set('X-Internal-Api-Key', CHAVE).set('X-User-Id', '7');
    expect(res.status).toBe(502);
    expect(userSapi.utilizadores).toHaveLength(1);
  });
});
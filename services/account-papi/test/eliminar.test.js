// SCRUM-99 (PER-08): DELETE /me da Account PAPI pela app inteira (supertest), com uma User SAPI falsa em
// memória, um Auth0 falso e um RabbitMQ falso. A intenção fica persistida antes do Auth0.
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { criarLogger, ErroApi, servicoIndisponivel } from '@garms/common';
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
  // Acrescenta ao falso existente apenas a nova operação, sem alterar test/utils.js.
  const pendentes = new Map();
  if (typeof userSapi.registarEliminacaoConta !== 'function') {
    userSapi.registarEliminacaoConta = vi.fn(async (id, authSub) => {
      userSapi.chamadas?.push(['registarEliminacaoConta', id, authSub]);
      pendentes.set(id, authSub);
      return { idUtilizador: id };
    });
  }
  const app = criarApp({ logger, chaveInterna: CHAVE, userSapi, eventos, auth0 });
  const pedir = () => {
    const r = request(app).delete('/api/v1/me').set('X-Internal-Api-Key', CHAVE);
    return idUtilizador === null ? r : r.set('X-User-Id', idUtilizador);
  };
  return { userSapi, auth0, eventos, pedir, pendentes };
}

describe('DELETE /me (PER-08)', () => {
  it('204: regista a intenção antes do Auth0, apaga na User SAPI e publica user.deleted', async () => {
    const { pedir, userSapi, auth0, eventos, pendentes } = montar();
    const res = await pedir();

    expect(res.status).toBe(204);
    expect(res.text).toBe('');
    expect(auth0.eliminarUtilizador).toHaveBeenCalledWith('auth0|sara');
    expect(userSapi.chamadas).toEqual([
      ['obterPorId', 7],
      ['registarEliminacaoConta', 7, 'auth0|sara'],
      ['eliminar', 7],
    ]);
    expect(eventos.publicarSemFalhar).toHaveBeenCalledWith('user.deleted', { idUtilizador: 7, data: {} });
    // A tarefa persiste até o processador de recuperação a concluir.
    expect(pendentes.get(7)).toBe('auth0|sara');
    // Só a conta de quem fez o pedido
    expect(userSapi.utilizadores.map((u) => u.idUtilizador)).toEqual([8]);
  });

  it('regista antes do Auth0, que é apagado antes da User SAPI', async () => {
    const ordem = [];
    const userSapi = userSapiFalsa([utilizador(7, 'auth0|sara')]);
    const eliminar = userSapi.eliminar;
    userSapi.eliminar = async (id) => {
      ordem.push('user-sapi');
      return eliminar(id);
    };
    const auth0 = { configurado: true, eliminarUtilizador: vi.fn(async () => ordem.push('auth0')) };
    const { pedir } = montar({ userSapi, auth0 });
    userSapi.registarEliminacaoConta.mockImplementationOnce(async (id, authSub) => {
      ordem.push('registar');
      userSapi.chamadas.push(['registarEliminacaoConta', id, authSub]);
      return { idUtilizador: id };
    });
    await pedir();
    expect(ordem).toEqual(['registar', 'auth0', 'user-sapi']);
  });

  it('502 se o Auth0 falhar: a intenção fica registada, sem apagar MySQL nem publicar', async () => {
    const auth0 = {
      configurado: true,
      eliminarUtilizador: vi.fn(async () => {
        throw authIndisponivel('Auth0 respondeu 500');
      }),
    };
    const { pedir, userSapi, eventos, pendentes } = montar({ auth0 });
    const res = await pedir();

    expect(res.status).toBe(502);
    expect(res.body).toEqual({ codigo: 'AUTH_INDISPONIVEL', mensagem: 'Não foi possível eliminar a conta. Tente daqui a pouco.' });
    expect(userSapi.chamadas).toEqual([['obterPorId', 7], ['registarEliminacaoConta', 7, 'auth0|sara']]);
    expect(pendentes.get(7)).toBe('auth0|sara');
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

  it('204 com RabbitMQ indisponível: mantém a intenção para recuperação', async () => {
    const eventos = { publicarSemFalhar: vi.fn(async () => null) };
    const { pedir, pendentes } = montar({ eventos });
    const res = await pedir();
    expect(res.status).toBe(204);
    expect(pendentes.get(7)).toBe('auth0|sara');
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

  it('não contacta o Auth0 quando falha o registo persistente', async () => {
    const { pedir, userSapi, auth0, eventos } = montar();
    userSapi.registarEliminacaoConta.mockRejectedValueOnce(servicoIndisponivel());

    const resposta = await pedir();
    expect(resposta.status).toBe(503);
    expect(userSapi.utilizadores).toHaveLength(2);
    expect(auth0.eliminarUtilizador).not.toHaveBeenCalled();
    expect(eventos.publicarSemFalhar).not.toHaveBeenCalled();
  });

  it('preserva a intenção quando a User SAPI falha depois do Auth0', async () => {
    const { pedir, userSapi, auth0, eventos, pendentes } = montar();
    userSapi.eliminar = vi.fn(async () => {
      throw servicoIndisponivel();
    });

    const resposta = await pedir();
    expect(resposta.status).toBe(503);
    expect(auth0.eliminarUtilizador).toHaveBeenCalledWith('auth0|sara');
    expect(userSapi.utilizadores).toHaveLength(2);
    expect(pendentes.get(7)).toBe('auth0|sara');
    expect(eventos.publicarSemFalhar).not.toHaveBeenCalled();
  });

  it('não apaga a identidade se o registo falhar com conflito', async () => {
    const { pedir, userSapi, auth0 } = montar();
    userSapi.registarEliminacaoConta.mockRejectedValueOnce(
      new ErroApi(409, 'ELIMINACAO_CONFLITANTE', 'Existe uma eliminação pendente para outra identidade.'),
    );

    const resposta = await pedir();
    // O cliente User SAPI traduz um 409 interno em 503 na Account PAPI.
    // O falso devolve diretamente ErroApi, pelo que a rota mantém o 409.
    expect(resposta.status).toBe(409);
    expect(auth0.eliminarUtilizador).not.toHaveBeenCalled();
  });
});

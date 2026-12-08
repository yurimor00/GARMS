// SCRUM-99 (PER-08): DELETE /api/v1/me pela app inteira (supertest), com a Account PAPI falsa.
// A autenticação falsa põe o payload do token (com a claim auth_time) e o idUtilizador no pedido.
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { ErroApi, criarLogger, servicoIndisponivel } from '@garms/common';
import { criarApp } from '../src/app.js';
import { CLAIMS } from '../src/auth.js';
import { LOGIN_RECENTE_SEGUNDOS, loginRecente, rotasMe } from '../src/rotas/me.js';

const logger = criarLogger({ servico: 'eapi', nivel: 'silent' });
const agoraSegundos = () => Math.floor(Date.now() / 1000);

function montar({
  authTime = agoraSegundos(),
  accountPapi = { eliminarConta: vi.fn(async () => true) },
  cache = { apagar: vi.fn(async () => {}) },
} = {}) {
  const autenticado = (req, res, next) => {
    // authTime null = token sem a claim (undefined não serve: ativava o valor por omissão do parâmetro)
    req.auth = { payload: { sub: 'auth0|teste1', ...(authTime === null ? {} : { [CLAIMS.authTime]: authTime }) } };
    req.idUtilizador = 7;
    next();
  };
  const app = criarApp({ logger, autenticar: [autenticado], rotas: [rotasMe({ accountPapi, wardrobePapi: {}, cache })] });
  return { pedir: () => request(app).delete('/api/v1/me'), accountPapi, cache };
}

describe('DELETE /api/v1/me (PER-08)', () => {
  it('204 com login recente: elimina a conta do utilizador autenticado e limpa a cache', async () => {
    const { pedir, accountPapi, cache } = montar();
    const res = await pedir();
    expect(res.status).toBe(204);
    expect(res.text).toBe('');
    expect(accountPapi.eliminarConta).toHaveBeenCalledWith(7);
    expect(cache.apagar).toHaveBeenCalledWith('auth0|teste1');
  });

  it.each([
    ['login com mais de 5 minutos', () => agoraSegundos() - LOGIN_RECENTE_SEGUNDOS - 10],
    ['token sem a claim auth_time', () => null],
    ['auth_time que não é um número', () => 'ontem'],
  ])('401 REAUTENTICACAO_NECESSARIA (%s), sem apagar nada', async (_, authTime) => {
    const { pedir, accountPapi, cache } = montar({ authTime: authTime() });
    const res = await pedir();
    expect(res.status).toBe(401);
    expect(res.body).toEqual({
      codigo: 'REAUTENTICACAO_NECESSARIA',
      mensagem: 'Volte a iniciar sessão para confirmar a eliminação da conta.',
    });
    expect(accountPapi.eliminarConta).not.toHaveBeenCalled();
    expect(cache.apagar).not.toHaveBeenCalled();
  });

  it('204 também se a conta já não existia (pedido repetido)', async () => {
    const { pedir, cache } = montar({ accountPapi: { eliminarConta: vi.fn(async () => null) } });
    expect((await pedir()).status).toBe(204);
    expect(cache.apagar).toHaveBeenCalled();
  });

  it('502 AUTH_INDISPONIVEL tal como vem da Account PAPI, sem limpar a cache', async () => {
    const erro = new ErroApi(502, 'AUTH_INDISPONIVEL', 'Não foi possível eliminar a conta. Tente daqui a pouco.');
    const { pedir, cache } = montar({ accountPapi: { eliminarConta: vi.fn(async () => Promise.reject(erro)) } });
    const res = await pedir();
    expect(res.status).toBe(502);
    expect(res.body.codigo).toBe('AUTH_INDISPONIVEL');
    expect(cache.apagar).not.toHaveBeenCalled();
  });

  it('503 se a Account PAPI não responder', async () => {
    const { pedir } = montar({ accountPapi: { eliminarConta: vi.fn(async () => Promise.reject(servicoIndisponivel())) } });
    expect((await pedir()).status).toBe(503);
  });
});

describe('loginRecente', () => {
  const agora = Date.parse('2026-12-08T12:00:00Z');
  const s = Math.floor(agora / 1000);
  it.each([
    [s, true],
    [s - LOGIN_RECENTE_SEGUNDOS, true],
    [s - LOGIN_RECENTE_SEGUNDOS - 1, false],
    [s + 30, true], // relógios ligeiramente desacertados
    [s + 3600, false],
    [null, false],
  ])('auth_time %s → %s', (authTime, esperado) => {
    expect(loginRecente({ [CLAIMS.authTime]: authTime }, agora)).toBe(esperado);
  });
});
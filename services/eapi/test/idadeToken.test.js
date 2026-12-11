import { describe, expect, it, vi } from 'vitest';
import {
  IDADE_MAXIMA_ACCESS_TOKEN_SEGUNDOS,
  verificarIdadeToken,
  exigirIdadeToken,
} from '../src/auth.js';

const AGORA = 1_800_000_000;

describe('SCRUM-49: limite de idade de access tokens apos eliminacao', () => {
  it('aceita um token recente', () => {
    const payload = { sub: 'auth0|teste', iat: AGORA - 60 };
    expect(verificarIdadeToken(payload, AGORA)).toBe(payload);
  });

  it('aceita exatamente o limite de 24 horas', () => {
    expect(IDADE_MAXIMA_ACCESS_TOKEN_SEGUNDOS).toBe(86400);
    expect(verificarIdadeToken({ iat: AGORA - 86400 }, AGORA)).toBeTruthy();
  });

  it('recusa token antigo ainda que o emissor pudesse indicar exp posterior', () => {
    expect(() => verificarIdadeToken({ iat: AGORA - 86401, exp: AGORA + 3600 }, AGORA))
      .toThrow();
  });

  it('recusa token sem iat', () => {
    expect(() => verificarIdadeToken({ sub: 'auth0|teste' }, AGORA))
      .toThrow();
  });

  it('recusa token com iat muito no futuro ou invalido', () => {
    for (const iat of [AGORA + 61, '123', -1, null]) {
      expect(() => verificarIdadeToken({ iat }, AGORA)).toThrow();
    }
  });

  it('middleware REST valida antes de resolver a conta', () => {
    const next = vi.fn();
    exigirIdadeToken({ auth: { payload: { iat: Math.floor(Date.now() / 1000) } } }, {}, next);
    expect(next).toHaveBeenCalledWith();
  });

  it('middleware REST impede a passagem de token invalido', () => {
    const next = vi.fn();
    exigirIdadeToken({ auth: { payload: { iat: 1 } } }, {}, next);
    expect(next).toHaveBeenCalledOnce();
    expect(next.mock.calls[0][0]).toMatchObject({ estado: 401 });
  });
});

// Validação do access token (regra 3) e resposta 401 NaoAutenticado do contrato.
import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { criarLogger, tratarErros } from '@garms/common';
import { validarToken } from '../src/auth.js';
import { AUDIENCE, criarAuth0Falso, DOMINIO } from './auth.helpers.js';

const logger = criarLogger({ servico: 'eapi', nivel: 'silent' });
let auth0;

// App mínima: só o middleware e uma rota que devolve o payload do token
function appCom(middleware) {
  const app = express();
  app.get('/protegido', middleware, (req, res) => res.json({ sub: req.auth.payload.sub }));
  app.use(tratarErros(logger));
  return app;
}

beforeAll(async () => {
  auth0 = await criarAuth0Falso();
});
afterAll(() => auth0.fechar());

describe('EAPI: validarToken (access token do Auth0)', () => {
  const app = () => appCom(validarToken({ dominio: DOMINIO, audience: AUDIENCE, jwksUri: auth0.jwksUri, logger }));

  it('aceita um token válido e põe o payload em req.auth', async () => {
    const res = await request(app()).get('/protegido').set('Authorization', `Bearer ${await auth0.token()}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ sub: 'auth0|teste1' });
  });

  it('sem token: 401 NAO_AUTENTICADO no formato Erro, com WWW-Authenticate', async () => {
    const res = await request(app()).get('/protegido');
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ codigo: 'NAO_AUTENTICADO', mensagem: 'Sessão inválida ou expirada.' });
    expect(res.headers['www-authenticate']).toMatch(/^Bearer/);
  });

  it('token expirado: 401 com a mensagem «Sessão expirada.»', async () => {
    const expirado = await auth0.token({}, { expiraEm: Math.floor(Date.now() / 1000) - 60 });
    const res = await request(app()).get('/protegido').set('Authorization', `Bearer ${expirado}`);
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ codigo: 'NAO_AUTENTICADO', mensagem: 'Sessão expirada.' });
  });

  it.each([
    ['de outra API (audience errado)', { audience: 'https://outra.api' }],
    ['de outro tenant (issuer errado)', { issuer: 'https://outro.eu.auth0.com/' }],
    ['assinado com uma chave que não é do Auth0', { chave: 'outra' }],
  ])('recusa um token %s', async (_, opcoes) => {
    const res = await request(app()).get('/protegido').set('Authorization', `Bearer ${await auth0.token({}, opcoes)}`);
    expect(res.status).toBe(401);
    expect(res.body.codigo).toBe('NAO_AUTENTICADO');
  });

  it('recusa um token HS256 (só aceita RS256)', async () => {
    const h = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const p = Buffer.from(JSON.stringify({ sub: 'x', aud: AUDIENCE, iss: `https://${DOMINIO}/` })).toString('base64url');
    const res = await request(app()).get('/protegido').set('Authorization', `Bearer ${h}.${p}.assinatura`);
    expect(res.status).toBe(401);
  });

  it.each(['Bearer', 'Bearer nao-e-um-jwt', 'Basic dXNlcjpwYXNz'])('recusa o cabeçalho «%s»', async (cabecalho) => {
    const res = await request(app()).get('/protegido').set('Authorization', cabecalho);
    expect(res.status).toBe(401);
    expect(res.body.codigo).toBe('NAO_AUTENTICADO');
  });

  it('se o JWKS do Auth0 não responder: 503 (não manda o utilizador para o login)', async () => {
    const semJwks = appCom(
      validarToken({ dominio: DOMINIO, audience: AUDIENCE, jwksUri: 'http://127.0.0.1:9/jwks.json', logger }),
    );
    const res = await request(semJwks).get('/protegido').set('Authorization', `Bearer ${await auth0.token()}`);
    expect(res.status).toBe(503);
    expect(res.body.codigo).toBe('SERVICO_INDISPONIVEL');
  });
});

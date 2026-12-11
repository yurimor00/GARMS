// Validação do access token do Auth0 (regra 3: o utilizador vem sempre do token).
// RS256 com as chaves do JWKS do tenant, `iss` e `aud` corretos. Nunca se desliga, nem nos testes:
// os testes unitários usam um JWKS local e os de API um token real de um utilizador de teste.
import { auth } from 'express-oauth2-jwt-bearer';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { naoAutenticado, servicoIndisponivel } from '@garms/common';

/** Claims que a Action post-login do Auth0 acrescenta ao access token. */
export const CLAIMS = {
  email: 'https://garms/email',
  nome: 'https://garms/name',
  authTime: 'https://garms/auth_time',
};

// A biblioteca embrulha tudo em InvalidTokenError (401), incluindo falhas a obter o JWKS.
// Essas não são culpa do token: respondem 503 para a app tentar outra vez em vez de voltar ao login.
const FALHA_JWKS = /jwks|timed out|timeout|fetch failed|econnrefused|enotfound|expected 200/i;
// O mesmo no jose (handshake do /ws): códigos de erro que vêm das chaves e não do token
const FALHAS_CHAVES = new Set(['ERR_JWKS_TIMEOUT', 'ERR_JWKS_INVALID']);

/**
 * Valida um access token fora do Express (handshake do WebSocket /ws, SUG-06): as mesmas regras do
 * validarToken (RS256, JWKS do tenant, iss e aud), com o jose.
 * @param {{ dominio: string, audience: string, jwksUri?: string }} opcoes
 * @returns {(token: string) => Promise<object>} devolve o payload; lança 401 NAO_AUTENTICADO se o token for
 *   inválido ou 503 se não conseguir obter as chaves do Auth0
 */
// SCRUM-49 (Passo 219): tokens de acesso demasiado antigos nao podem recriar
// contas apagadas, mesmo que o issuer tenha emitido exp mais distante.
// A retencao de bloqueios (48 h) e superior a este maximo (24 h).
export const IDADE_MAXIMA_ACCESS_TOKEN_SEGUNDOS = 24 * 60 * 60;
const DESVIO_RELOGIO_SEGUNDOS = 60;

/** A mesma politica de idade protege REST e WebSocket, antes de resolver/criar conta. */
export function verificarIdadeToken(payload, agoraSegundos = Math.floor(Date.now() / 1000)) {
  const emitidoEm = payload?.iat;
  if (!Number.isSafeInteger(emitidoEm) || emitidoEm <= 0 ||
      emitidoEm > agoraSegundos + DESVIO_RELOGIO_SEGUNDOS ||
      agoraSegundos - emitidoEm > IDADE_MAXIMA_ACCESS_TOKEN_SEGUNDOS) {
    throw naoAutenticado('Sessao invalida ou expirada. Inicie sessao novamente.');
  }
  return payload;
}

export function exigirIdadeToken(req, _res, next) {
  try {
    verificarIdadeToken(req.auth?.payload);
    next();
  } catch (erro) {
    next(erro);
  }
}

export function criarVerificadorToken({ dominio, audience, jwksUri }) {
  const chaves = createRemoteJWKSet(new URL(jwksUri ?? `https://${dominio}/.well-known/jwks.json`));
  return async function verificarToken(token) {
    if (typeof token !== 'string' || token === '') throw naoAutenticado();
    try {
      const { payload } = await jwtVerify(token, chaves, { issuer: `https://${dominio}/`, audience, algorithms: ['RS256'] });
      return payload;
    } catch (erro) {
      // Sem code do jose (ex.: fetch failed) ou JWKS sem resposta/inválido: o problema são as chaves, não o token
      if (!erro.code || FALHAS_CHAVES.has(erro.code)) {
        const indisponivel = servicoIndisponivel('Não foi possível validar a sessão. Tente daqui a pouco.');
        indisponivel.causa = erro.message;
        throw indisponivel;
      }
      throw naoAutenticado(erro.code === 'ERR_JWT_EXPIRED' ? 'Sessão expirada.' : 'Sessão inválida ou expirada.');
    }
  };
}

/**
 * @param {{ dominio: string, audience: string, jwksUri?: string, logger?: import('pino').Logger }} opcoes
 *   dominio: AUTH0_DOMAIN (ex.: login.garms.pt). O issuer é https://<dominio>/.
 *   jwksUri: só para os testes (por omissão https://<dominio>/.well-known/jwks.json).
 */
export function validarToken({ dominio, audience, jwksUri, logger }) {
  const verificar = auth({
    issuer: `https://${dominio}/`,
    audience,
    jwksUri: jwksUri ?? `https://${dominio}/.well-known/jwks.json`,
    tokenSigningAlg: 'RS256',
  });

  return (req, res, next) =>
    verificar(req, res, (erro) => {
      if (!erro) return next();

      const log = req.log ?? logger;
      if (FALHA_JWKS.test(erro.message ?? '')) {
        log?.warn({ motivo: erro.message }, 'não foi possível obter as chaves do Auth0 (JWKS)');
        return next(servicoIndisponivel('Não foi possível validar a sessão. Tente daqui a pouco.'));
      }

      // O motivo vai só para o log (em debug); para fora, uma mensagem genérica
      log?.debug({ motivo: erro.message }, 'token recusado');
      if (erro.headers?.['WWW-Authenticate']) res.set('WWW-Authenticate', erro.headers['WWW-Authenticate']);
      const expirado = /"exp" claim/.test(erro.message ?? '');
      next(naoAutenticado(expirado ? 'Sessão expirada.' : 'Sessão inválida ou expirada.'));
    });
}

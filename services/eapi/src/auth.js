// Validação do access token do Auth0 (regra 3: o utilizador vem sempre do token).
// RS256 com as chaves do JWKS do tenant, `iss` e `aud` corretos. Nunca se desliga, nem nos testes:
// os testes unitários usam um JWKS local e os de API um token real de um utilizador de teste.
import { auth } from 'express-oauth2-jwt-bearer';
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

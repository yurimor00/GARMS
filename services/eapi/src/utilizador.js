// ACC-01: converte o `sub` do token do Auth0 no `idUtilizador` interno.
// Primeiro procura no Redis; se não estiver, pede à Account PAPI (POST /accounts, que cria a conta
// no primeiro login) e guarda a correspondência. Depois disto, req.idUtilizador vai para as PAPIs
// em X-User-Id. Se o Redis falhar, a EAPI continua a funcionar (só perde a cache).
import { naoAutenticado } from '@garms/common';
import { CLAIMS } from './auth.js';

const PREFIXO = 'eapi:utilizador:';
const NOME_MAXIMO = 45; // ContaResolver.nome nos contratos
const EMAIL_VALIDO = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Algumas horas (CLAUDE.md, secção Cache). Ao eliminar a conta, a chave é apagada por evento. */
export const TTL_UTILIZADOR_SEGUNDOS = 6 * 60 * 60;

/**
 * Cache sub → idUtilizador no Redis. Todas as chaves têm TTL (regra do Redis no compose).
 * @param {import('redis').RedisClientType} redis
 */
export function criarCacheUtilizadores(redis, { ttlSegundos = TTL_UTILIZADOR_SEGUNDOS, logger } = {}) {
  return {
    async obter(sub) {
      if (!redis.isReady) return null;
      try {
        const valor = await redis.get(PREFIXO + sub);
        const id = Number(valor);
        return valor !== null && Number.isInteger(id) && id > 0 ? id : null;
      } catch (erro) {
        logger?.warn({ erro: erro.message }, 'cache de utilizadores indisponível (leitura)');
        return null;
      }
    },
    async guardar(sub, idUtilizador) {
      if (!redis.isReady) return;
      try {
        await redis.set(PREFIXO + sub, String(idUtilizador), { EX: ttlSegundos });
      } catch (erro) {
        logger?.warn({ erro: erro.message }, 'cache de utilizadores indisponível (escrita)');
      }
    },
    /** GET /me: a conta já não existe; esquece a correspondência para o próximo login a resolver de novo. */
    async apagar(sub) {
      if (!redis.isReady) return;
      try {
        await redis.del(PREFIXO + sub);
      } catch (erro) {
        logger?.warn({ erro: erro.message }, 'cache de utilizadores indisponível (apagar)');
      }
    },
  };
}

/** Dados para o POST /accounts, tirados do token (sub e claims da Action post-login). */
export function contaDoToken(payload) {
  const email = typeof payload[CLAIMS.email] === 'string' ? payload[CLAIMS.email].trim() : '';
  if (!payload.sub || !EMAIL_VALIDO.test(email)) return null;

  // Sem nome (ex.: utilizador criado no dashboard), usa a parte do email antes do @
  const nomeClaim = typeof payload[CLAIMS.nome] === 'string' ? payload[CLAIMS.nome].trim() : '';
  const nome = (nomeClaim || email.split('@')[0]).slice(0, NOME_MAXIMO);
  return { authSub: payload.sub, nome, email };
}

/**
 * sub do token → idUtilizador (Redis ou POST /accounts). Usado pelo middleware e pelo handshake do /ws.
 * @param {{ cache: ReturnType<typeof criarCacheUtilizadores>,
 *           accountPapi: { resolverConta: (conta: object) => Promise<number> }, log?: import('pino').Logger }} dependencias
 * @param {object} payload payload do access token já validado
 * @returns {Promise<number>} lança 401 se o token não tiver os dados da conta, ou o erro da Account PAPI
 */
export async function idUtilizadorDoToken({ cache, accountPapi, log }, payload) {
  const idUtilizador = payload?.sub ? await cache.obter(payload.sub) : null;
  if (idUtilizador) return idUtilizador;

  const conta = contaDoToken(payload ?? {});
  if (!conta) {
    // A Action post-login não acrescentou o email: problema de configuração do Auth0
    log?.error('token sem sub ou sem a claim https://garms/email (ver a Action post-login)');
    throw naoAutenticado('A sessão não tem os dados da conta. Inicie sessão outra vez.');
  }
  const novo = await accountPapi.resolverConta(conta);
  await cache.guardar(conta.authSub, novo);
  return novo;
}

/**
 * Middleware: corre depois de validarToken (precisa de req.auth.payload).
 * @param {{ cache: ReturnType<typeof criarCacheUtilizadores>,
 *           accountPapi: { resolverConta: (conta: object) => Promise<number> } }} dependencias
 */
export function resolverUtilizador({ cache, accountPapi }) {
  return async (req, res, next) => {
    try {
      const idUtilizador = await idUtilizadorDoToken({ cache, accountPapi, log: req.log }, req.auth?.payload ?? {});

      req.idUtilizador = idUtilizador;
      // O id interno não é um dado pessoal direto; ajuda a seguir os pedidos de uma conta nos logs
      if (req.log) req.log = req.log.child({ idUtilizador });
      next();
    } catch (erro) {
      if (erro.causa) req.log?.warn({ causa: erro.causa }, 'ACC-01: não foi possível resolver a conta');
      next(erro);
    }
  };
}

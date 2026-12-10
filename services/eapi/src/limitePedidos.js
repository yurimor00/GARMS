// Rate limiting da EAPI (#71): contrato «Rate limiting em todos os endpoints (resposta 429 DemasiadosPedidos),
// com contadores partilhados no Redis».
// - Um contador por utilizador (o `sub` do access token), não por IP: o tráfego público chega pelo Cloudflare
//   Tunnel e o Traefik não confia no X-Forwarded-For do cloudflared, por isso a EAPI vê o mesmo IP (o do pod do
//   cloudflared) para toda a gente. E pessoas na mesma rede partilhariam o limite.
// - Corre depois de validar o token (precisa do `sub`) e antes do ACC-01, por isso também protege a criação
//   da conta no primeiro login.
// - Contadores no Redis (rate-limit-redis): as réplicas da EAPI somam no mesmo contador.
// - Se o Redis falhar, os pedidos passam sem limite (a mesma regra da cache sub → idUtilizador): o Redis em
//   baixo não pode parar a EAPI.
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { RedisStore } from 'rate-limit-redis';
import { ErroApi } from '@garms/common';

export const JANELA_MS = 60_000;
export const PREFIXO_REDIS = 'eapi:limite:';

/**
 * @param {{
 *   limitePorMinuto: number,
 *   redis?: import('redis').RedisClientType,
 *   store?: import('express-rate-limit').Store,
 *   logger?: import('pino').Logger,
 * }} opcoes
 *   redis: cliente partilhado da EAPI. Sem ele (ou com `store`), os contadores ficam em memória (só nos testes).
 */
export function limitarPedidos({ limitePorMinuto, redis, store, logger }) {
  const lojaRedis = !store && redis
    ? new RedisStore({ sendCommand: (...argumentos) => redis.sendCommand(argumentos), prefix: PREFIXO_REDIS })
    : undefined;

  return rateLimit({
    windowMs: JANELA_MS,
    limit: limitePorMinuto,
    store: store ?? lojaRedis,
    // Cabeçalhos RateLimit e RateLimit-Policy (IETF draft-7); ao passar o limite, também o Retry-After do contrato
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: (req) => req.auth?.payload?.sub ?? ipKeyGenerator(req.ip ?? ''),
    // O cliente do Redis guarda os comandos em fila enquanto está desligado: sem este salto, os pedidos
    // ficavam à espera do Redis. A falha da ligação já é registada pelo server.js.
    skip: () => Boolean(redis) && !store && !redis.isReady,
    passOnStoreError: true,
    logger: {
      error: (erro) => logger?.warn({ erro: erro?.message }, 'rate limiting sem Redis: pedido deixado passar'),
      warn: (erro) => logger?.warn({ erro: erro?.message }, 'aviso do rate limiting'),
    },
    // A chave é o `sub`, não o IP: o aviso sobre o X-Forwarded-For (que o Traefik envia) não se aplica
    validate: { xForwardedForHeader: false },
    handler: (req, res, next) => next(new ErroApi(429, 'DEMASIADOS_PEDIDOS', 'Demasiados pedidos. Tente daqui a pouco.')),
  });
}

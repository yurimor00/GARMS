// Arranque da EAPI: lê a configuração, liga ao Redis e ao RabbitMQ e abre a porta.
// Se o Redis ou o RabbitMQ ainda não estiverem disponíveis, a EAPI arranca na mesma:
// o /health responde 503 até as ligações estarem feitas (readinessProbe) e os clientes voltam a tentar.
import { readFileSync } from 'node:fs';
import { createClient } from 'redis';
import { criarLogger, criarLigacaoRabbit } from '@garms/common';
import { criarClienteAccountPapi } from './accountPapi.js';
import { criarProtecaoContaAtiva } from './contaAtiva.js';
import { criarApp, SERVICO } from './app.js';
import { criarVerificadorToken, validarToken, exigirIdadeToken, verificarIdadeToken } from './auth.js';
import { criarCacheCatalogo } from './catalogo.js';
import { lerConfig } from './config.js';
import { limitarPedidos } from './limitePedidos.js';
import { rotasCatalogo } from './rotas/catalogo.js';
import { rotasMe } from './rotas/me.js';
import { rotasMeteorologia } from './rotas/meteorologia.js';
import { rotasHoje } from './rotas/hoje.js';
import { rotasPecas } from './rotas/pecas.js';
import { criarTempoReal } from './tempoReal.js';
import { criarCacheUtilizadores, idUtilizadorDoToken, resolverUtilizador } from './utilizador.js';
import { criarClienteWardrobePapi } from './wardrobePapi.js';
import { criarClienteWardrobeSapi } from './wardrobeSapi.js';
import { rotasConjuntos } from './rotas/conjuntos.js';
import { rotasRegistosUso } from './rotas/registosUso.js';
import { criarClienteWeatherSapi } from './weatherSapi.js';
import { rotaWebhookAlertas } from './webhookAlertas.js';

const { version: versao } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

const config = lerConfig();
const logger = criarLogger({ servico: SERVICO, nivel: config.nivelLog });

// Redis: cache partilhada (rate limiting, sub → idUtilizador, catálogo). O cliente volta a ligar sozinho.
// Nova tentativa com espera crescente (100 ms, 200 ms, … até 5 s).
const redis = createClient({
  url: config.redisUrl,
  socket: { reconnectStrategy: (tentativas) => Math.min(100 * 2 ** tentativas, 5000) },
});
// Um aviso por falha; as tentativas seguintes só em debug (senão uma falha longa enche os logs)
let redisEmFalha = false;
redis.on('error', (erro) => {
  logger[redisEmFalha ? 'debug' : 'warn']({ erro: erro.message }, 'erro na ligação ao Redis');
  redisEmFalha = true;
});
redis.on('ready', () => {
  redisEmFalha = false;
  logger.info('ligado ao Redis');
});
redis.connect().catch(() => {}); // as falhas já são registadas no evento "error"

// RabbitMQ: a EAPI consome weather.alert para o WebSocket (mais abaixo); recommendation.ready fica para o SCRUM-127
const rabbit = criarLigacaoRabbit({ url: config.rabbitmqUrl, logger, nomeLigacao: SERVICO });

// Clientes das PAPIs e cache sub → idUtilizador, partilhados pela autenticação e pelas rotas
const cache = criarCacheUtilizadores(redis, { logger });
const accountPapi = criarClienteAccountPapi({ url: config.accountPapiUrl, chaveInterna: config.chaveInterna });
// SCRUM-49: mesmo com um id em cache, confirmar que a conta permanece ativa.
const protecaoContaAtiva = criarProtecaoContaAtiva({ cache, accountPapi });
const wardrobePapi = criarClienteWardrobePapi({ url: config.wardrobePapiUrl, chaveInterna: config.chaveInterna });
// Catálogo (WDB-02): leitura direta à Wardrobe SAPI, com 1 h de cache em memória
const wardrobeSapi = criarClienteWardrobeSapi({ url: config.wardrobeSapiUrl, chaveInterna: config.chaveInterna });
const catalogo = criarCacheCatalogo({ wardrobeSapi, logger });
// Meteorologia (SUG-03, SUG-04): leitura direta à Weather SAPI, que já tem a cache de 30 min no Redis.
// 10 s de tempo limite: sem cache, a Weather SAPI ainda chama o Open-Meteo.
const weatherSapi = criarClienteWeatherSapi({ url: config.weatherSapiUrl, chaveInterna: config.chaveInterna, timeoutMs: 10_000 });

// Autenticação de todo o /api/v1: token do Auth0 → sub → idUtilizador (ACC-01).
// O rate limiting (#71) fica no meio: precisa do sub do token e protege também a criação da conta.
const autenticar = [
  validarToken({ dominio: config.auth0Dominio, audience: config.auth0Audience, logger }),
  exigirIdadeToken,
  limitarPedidos({ redis, limitePorMinuto: config.limitePedidosPorMinuto, logger }),
  resolverUtilizador({ cache, accountPapi }),
  protecaoContaAtiva.middleware,
];

// SUG-07: sem segredo o webhook recusa tudo com 503; avisa já no arranque para não ser descoberto na demo
if (!config.segredoWebhookAlertas) {
  logger.warn('WEATHER_ALERT_WEBHOOK_SECRET em falta: o webhook de alertas responde 503 WEBHOOK_INDISPONIVEL');
}

const app = criarApp({
  logger,
  autenticar,
  webhooks: [rotaWebhookAlertas({ segredo: config.segredoWebhookAlertas, weatherSapi, logger })],
  rotas: [
    rotasMe({ accountPapi, wardrobePapi, cache }),
    rotasCatalogo({ catalogo }),
    rotasPecas({ wardrobePapi }),
    rotasConjuntos({ wardrobePapi }),
    rotasRegistosUso({ wardrobePapi, weatherSapi, accountPapi, cache }),
    rotasMeteorologia({ weatherSapi, accountPapi, cache }),
    rotasHoje({ weatherSapi, accountPapi, cache }),
  ],
  versao,
  trustProxy: config.trustProxy,
  verificacoes: {
    redis: async () => {
      if (!redis.isReady) throw new Error('sem ligação ao Redis');
      await redis.ping();
    },
    rabbitmq: () => rabbit.verificar(),
  },
});

const servidor = app.listen(config.porta, () => {
  logger.info({ porta: config.porta, versao }, 'EAPI a escutar');
});

// SUG-06: WebSocket /ws (Socket.IO) no mesmo servidor HTTP. O token valida-se no handshake com as mesmas regras
// do REST, e cada réplica recebe todos os weather.alert numa fila temporária só sua.
const tempoReal = criarTempoReal({
  servidorHttp: servidor,
  verificarToken: criarVerificadorToken({ dominio: config.auth0Dominio, audience: config.auth0Audience }),
  resolverId: async (payload) => {
    verificarIdadeToken(payload); // antes de consultar Redis ou POST /accounts
    const idUtilizador = await idUtilizadorDoToken({ cache, accountPapi, log: logger }, payload);
    // O handshake WebSocket passa pela mesma verificacao do REST.
    return protecaoContaAtiva.verificar({ idUtilizador, authSub: payload.sub, log: logger });
  },
  accountPapi,
  weatherSapi,
  logger,
  // Revalidar sessoes ja ligadas: um user.deleted perdido nao pode manter acesso indefinidamente.
  revalidarConta: ({ idUtilizador, authSub, log }) =>
    protecaoContaAtiva.verificar({ idUtilizador, authSub, log }),
});
// Cada replica recebe ambos os tipos de evento na sua propria fila temporaria.
// A revalidacao periodica e a alternativa de seguranca para eventos nao entregues.
rabbit.consumir('eapi.ws', (envelope) => tempoReal.tratarEvento(envelope), {
  temporaria: ['weather.alert', 'user.deleted'],
});

// Encerramento limpo (SIGTERM do Kubernetes/Docker): deixa de aceitar pedidos, acaba os que estão
// a meio e fecha as ligações. Se demorar mais de 10 s, sai à força.
let aEncerrar = false;
async function encerrar(sinal) {
  if (aEncerrar) return;
  aEncerrar = true;
  logger.info({ sinal }, 'a encerrar');
  setTimeout(() => process.exit(1), 10000).unref();

  tempoReal.io.disconnectSockets(true); // a app volta a ligar sozinha, a outra réplica
  servidor.close();
  await Promise.allSettled([redis.isOpen ? redis.quit() : Promise.resolve(), rabbit.fechar()]);
  logger.info('encerrada');
  process.exit(0);
}
process.on('SIGTERM', encerrar);
process.on('SIGINT', encerrar);

process.on('unhandledRejection', (erro) => logger.error({ err: erro }, 'promessa rejeitada sem tratamento'));

// Arranque da Weather SAPI: lê a configuração, liga ao Redis e ao RabbitMQ, começa a consumir eventos e
// abre a porta. As ligações são feitas em segundo plano (com novas tentativas): o serviço arranca na mesma
// se o Redis ou o broker ainda não estiverem prontos.
import { readFileSync } from 'node:fs';
import { createClient } from 'redis';
import { criarLigacaoRabbit, criarLogger } from '@garms/common';
import { criarApp, SERVICO } from './app.js';
import { lerConfig } from './config.js';
import { criarTratamentoEventos, FILA_EVENTOS } from './eventos.js';
import { criarServicoAlertas } from './alertas.js';
import { criarCobertura } from './cobertura.js';
import { criarServicoMeteorologia } from './meteorologia.js';
import { criarClienteOpenMeteo } from './openMeteo.js';

const { version: versao } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

const config = lerConfig();
const logger = criarLogger({ servico: SERVICO, nivel: config.nivelLog });

// Redis: cache da previsão e locais seguidos, partilhados por todas as réplicas.
// disableOfflineQueue: sem ligação, os comandos falham logo em vez de ficarem à espera. É isso que deixa
// a previsão continuar sem cache quando o Redis está em baixo.
const redis = createClient({
  url: config.redisUrl,
  disableOfflineQueue: true,
  socket: { connectTimeout: 2000, reconnectStrategy: (tentativas) => Math.min(100 * 2 ** tentativas, 5000) },
});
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

const rabbit = criarLigacaoRabbit({ url: config.rabbitmqUrl, logger, nomeLigacao: SERVICO });

const openMeteo = criarClienteOpenMeteo({ ...config.openMeteo, logger });
const meteorologia = criarServicoMeteorologia({ openMeteo, redis, eventos: rabbit, logger });
rabbit.consumir(FILA_EVENTOS, criarTratamentoEventos({ meteorologia, logger }));

// SUG-07: alertas do Tomorrow.io. Sem locais configurados, todos os alertas são ignorados: avisa já no arranque
if (config.locaisTomorrow.size === 0) {
  logger.warn('TOMORROW_LOCAIS em falta: os alertas meteorológicos vão ser todos ignorados');
}
const alertas = criarServicoAlertas({ locais: config.locaisTomorrow, redis, eventos: rabbit, logger });
// Decisão «Só cidades com alertas»: sem nomes no TOMORROW_LOCAIS não há cidades para escolher (422 no PUT /me/location)
const cobertura = criarCobertura(config.entradasTomorrow);
if (cobertura.cidades.length === 0) {
  logger.warn('TOMORROW_LOCAIS sem cidades com nome: não há localizações para escolher (formato id=lat,lon|Cidade|País)');
}

const app = criarApp({ logger, versao, chaveInterna: config.chaveInterna, meteorologia, alertas, cobertura });
const servidor = app.listen(config.porta, () => {
  logger.info({ porta: config.porta, versao }, 'Weather SAPI a escutar');
});

// Encerramento limpo (SIGTERM do Kubernetes/Docker): acaba os pedidos em curso, fecha o RabbitMQ e o Redis.
let aEncerrar = false;
function encerrar(sinal) {
  if (aEncerrar) return;
  aEncerrar = true;
  logger.info({ sinal }, 'a encerrar');
  setTimeout(() => process.exit(1), 10000).unref();
  servidor.close(async () => {
    await Promise.allSettled([rabbit.fechar(), redis.isOpen ? redis.quit() : Promise.resolve()]);
    logger.info('encerrada');
    process.exit(0);
  });
}
process.on('SIGTERM', encerrar);
process.on('SIGINT', encerrar);

process.on('unhandledRejection', (erro) => logger.error({ err: erro }, 'promessa rejeitada sem tratamento'));

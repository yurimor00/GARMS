// Arranque da Account PAPI: lê a configuração, cria o cliente da User SAPI, liga ao RabbitMQ e abre a porta.
// A ligação ao RabbitMQ é feita em segundo plano (com novas tentativas), como na Wardrobe PAPI: a PAPI
// arranca na mesma se o broker ainda não estiver pronto.
import { readFileSync } from 'node:fs';
import { criarLigacaoRabbit, criarLogger } from '@garms/common';
import { criarApp, SERVICO } from './app.js';
import { lerConfig } from './config.js';
import { criarClienteUserSapi } from './userSapi.js';

const { version: versao } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

const config = lerConfig();
const logger = criarLogger({ servico: SERVICO, nivel: config.nivelLog });

const rabbit = criarLigacaoRabbit({ url: config.rabbitmqUrl, logger, nomeLigacao: SERVICO });

const app = criarApp({
  logger,
  versao,
  chaveInterna: config.chaveInterna,
  userSapi: criarClienteUserSapi({ url: config.userSapiUrl, chaveInterna: config.chaveInterna }),
  eventos: rabbit,
});

const servidor = app.listen(config.porta, () => {
  logger.info({ porta: config.porta, versao, userSapiUrl: config.userSapiUrl }, 'Account PAPI a escutar');
});

// Encerramento limpo (SIGTERM do Kubernetes/Docker): acaba os pedidos em curso, fecha o RabbitMQ e sai.
let aEncerrar = false;
function encerrar(sinal) {
  if (aEncerrar) return;
  aEncerrar = true;
  logger.info({ sinal }, 'a encerrar');
  setTimeout(() => process.exit(1), 10000).unref();
  servidor.close(async () => {
    await rabbit.fechar();
    logger.info('encerrada');
    process.exit(0);
  });
}
process.on('SIGTERM', encerrar);
process.on('SIGINT', encerrar);

process.on('unhandledRejection', (erro) => logger.error({ err: erro }, 'promessa rejeitada sem tratamento'));

// Arranque da Account PAPI: lê a configuração, cria o cliente da User SAPI, liga ao RabbitMQ e abre a porta.
// A ligação ao RabbitMQ é feita em segundo plano (com novas tentativas), como na Wardrobe PAPI: a PAPI
// arranca na mesma se o broker ainda não estiver pronto.
import { readFileSync } from 'node:fs';
import { criarLigacaoRabbit, criarLogger } from '@garms/common';
import { criarApp, SERVICO } from './app.js';
import { criarClienteAuth0 } from './auth0.js';
import { lerConfig } from './config.js';
import { criarClienteUserSapi } from './userSapi.js';
import { criarClienteWardrobeSapi } from './wardrobeSapi.js';
import { criarClienteWeatherSapi } from './weatherSapi.js';

const { version: versao } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

const config = lerConfig();
const logger = criarLogger({ servico: SERVICO, nivel: config.nivelLog });

const rabbit = criarLigacaoRabbit({ url: config.rabbitmqUrl, logger, nomeLigacao: SERVICO });

// Management API do Auth0 (PER-08). Sem credenciais, só a eliminação da conta fica indisponível (502).
const auth0 = criarClienteAuth0(config.auth0);
if (!auth0.configurado) {
  logger.warn('sem AUTH0_MGMT_DOMAIN/AUTH0_M2M_CLIENT_ID/AUTH0_M2M_CLIENT_SECRET: DELETE /me vai responder 502');
}

// Wardrobe SAPI (PER-02). Sem WARDROBE_SAPI_URL, só a foto de perfil fica indisponível.
const wardrobeSapi = config.wardrobeSapiUrl
  ? criarClienteWardrobeSapi({ url: config.wardrobeSapiUrl, chaveInterna: config.chaveInterna })
  : null;
if (!wardrobeSapi) logger.warn('sem WARDROBE_SAPI_URL: PUT /me/avatar vai responder 503 e as contas vêm sem foto');

// Weather SAPI (SUG-05, só cidades com alertas). Sem WEATHER_SAPI_URL, só a gravação da localização fica indisponível.
const weatherSapi = config.weatherSapiUrl
  ? criarClienteWeatherSapi({ url: config.weatherSapiUrl, chaveInterna: config.chaveInterna })
  : null;
if (!weatherSapi) logger.warn('sem WEATHER_SAPI_URL: PUT /me/location vai responder 503');

const app = criarApp({
  logger,
  versao,
  chaveInterna: config.chaveInterna,
  userSapi: criarClienteUserSapi({ url: config.userSapiUrl, chaveInterna: config.chaveInterna }),
  eventos: rabbit,
  auth0,
  wardrobeSapi,
  weatherSapi,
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
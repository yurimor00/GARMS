// Configuração da Weather SAPI, toda a partir de variáveis de ambiente (.env local, Secrets no Kubernetes).
// Falha logo no arranque se faltar alguma obrigatória, em vez de rebentar no primeiro pedido.
// Não tem MySQL: a previsão vem do Open-Meteo e fica em cache no Redis.
import { lerLocaisTomorrow } from './alertas.js';
import { lerEntradasTomorrow } from './cobertura.js';

const NIVEIS_LOG = ['error', 'warn', 'info', 'debug'];

export function lerConfig(env = process.env) {
  const emFalta = ['INTERNAL_API_KEY', 'REDIS_URL', 'RABBITMQ_URL'].filter((nome) => !env[nome]);
  if (emFalta.length) {
    throw new Error(`Faltam variáveis de ambiente: ${emFalta.join(', ')} (ver .env.example)`);
  }

  const nivelLog = env.LOG_LEVEL ?? 'info';
  if (!NIVEIS_LOG.includes(nivelLog)) {
    throw new Error(`LOG_LEVEL inválido: ${nivelLog} (usar ${NIVEIS_LOG.join(', ')})`);
  }

  // Só PORT (não WEATHER_SAPI_PORT): o Kubernetes injeta <SERVICO>_PORT=tcp://… para cada Service
  const porta = env.PORT === undefined || env.PORT === '' ? 3003 : Number(env.PORT);
  if (!Number.isInteger(porta) || porta < 1 || porta > 65535) {
    throw new Error(`PORT inválido: "${env.PORT}" (inteiro entre 1 e 65535)`);
  }

  if (!/^rediss?:\/\/\S+$/.test(env.REDIS_URL)) {
    throw new Error('REDIS_URL inválido (ex.: redis://:<password>@redis:6379/0)');
  }
  if (!/^amqps?:\/\/\S+$/.test(env.RABBITMQ_URL)) {
    throw new Error('RABBITMQ_URL inválido (ex.: amqp://garms:<password>@rabbitmq:5672/garms)');
  }

  // Endereços completos do Open-Meteo (os mesmos nomes do .env.example e do scripts/verificar-recursos.mjs):
  // por omissão os públicos; mudam-se só para testes
  const urlPrevisao = env.OPEN_METEO_FORECAST_URL || 'https://api.open-meteo.com/v1/forecast';
  const urlGeocoding = env.OPEN_METEO_GEOCODING_URL || 'https://geocoding-api.open-meteo.com/v1/search';
  for (const [nome, valor] of [['OPEN_METEO_FORECAST_URL', urlPrevisao], ['OPEN_METEO_GEOCODING_URL', urlGeocoding]]) {
    if (!/^https?:\/\/\S+$/.test(valor)) throw new Error(`${nome} inválido: "${valor}"`);
  }

  return {
    porta,
    nivelLog,
    chaveInterna: env.INTERNAL_API_KEY,
    redisUrl: env.REDIS_URL,
    rabbitmqUrl: env.RABBITMQ_URL,
    openMeteo: { urlPrevisao, urlGeocoding },
    // SUG-07: id do local no Tomorrow.io → locationKey (ex.: garms-ponta-delgada=37.74,-25.67|Ponta Delgada|Portugal).
    // Opcional: sem ele todos os alertas são ignorados com um warn
    locaisTomorrow: lerLocaisTomorrow(env.TOMORROW_LOCAIS),
    // Decisão «Só cidades com alertas»: os mesmos locais, com nome e país, são as únicas cidades que se podem escolher
    entradasTomorrow: lerEntradasTomorrow(env.TOMORROW_LOCAIS),
  };
}

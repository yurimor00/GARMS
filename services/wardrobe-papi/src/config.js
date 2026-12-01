// Configuração da Wardrobe PAPI, toda a partir de variáveis de ambiente (.env local, Secrets no Kubernetes).
// Falha logo no arranque se faltar alguma obrigatória, em vez de rebentar no primeiro pedido.
// Não tem MySQL: as peças vivem na BD da Wardrobe SAPI, e a Wardrobe PAPI só lhe faz pedidos.

const NIVEIS_LOG = ['error', 'warn', 'info', 'debug'];

export function lerConfig(env = process.env) {
  const emFalta = ['INTERNAL_API_KEY', 'WARDROBE_SAPI_URL', 'RABBITMQ_URL'].filter((nome) => !env[nome]);
  if (emFalta.length) {
    throw new Error(`Faltam variáveis de ambiente: ${emFalta.join(', ')} (ver .env.example)`);
  }

  const nivelLog = env.LOG_LEVEL ?? 'info';
  if (!NIVEIS_LOG.includes(nivelLog)) {
    throw new Error(`LOG_LEVEL inválido: ${nivelLog} (usar ${NIVEIS_LOG.join(', ')})`);
  }

  // Só PORT (não WARDROBE_PAPI_PORT): o Kubernetes injeta <SERVICO>_PORT=tcp://… para cada Service
  const porta = env.PORT === undefined || env.PORT === '' ? 3006 : Number(env.PORT);
  if (!Number.isInteger(porta) || porta < 1 || porta > 65535) {
    throw new Error(`PORT inválido: "${env.PORT}" (inteiro entre 1 e 65535)`);
  }

  if (!/^https?:\/\/\S+$/.test(env.WARDROBE_SAPI_URL)) {
    throw new Error(`WARDROBE_SAPI_URL inválido: "${env.WARDROBE_SAPI_URL}" (ex.: http://wardrobe-sapi:3002/api/v1)`);
  }
  if (!/^amqps?:\/\/\S+$/.test(env.RABBITMQ_URL)) {
    throw new Error('RABBITMQ_URL inválido (ex.: amqp://garms:<password>@rabbitmq:5672/garms)');
  }

  return {
    porta,
    nivelLog,
    chaveInterna: env.INTERNAL_API_KEY,
    wardrobeSapiUrl: env.WARDROBE_SAPI_URL,
    rabbitmqUrl: env.RABBITMQ_URL,
  };
}

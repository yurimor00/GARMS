// Configuração da Account PAPI, toda a partir de variáveis de ambiente (.env local, Secrets no Kubernetes).
// Falha logo no arranque se faltar alguma obrigatória, em vez de rebentar no primeiro pedido.
// Não tem MySQL: a conta vive na BD da User SAPI, e a Account PAPI só lhe faz pedidos.

const NIVEIS_LOG = ['error', 'warn', 'info', 'debug'];

export function lerConfig(env = process.env) {
  const emFalta = ['INTERNAL_API_KEY', 'USER_SAPI_URL'].filter((nome) => !env[nome]);
  if (emFalta.length) {
    throw new Error(`Faltam variáveis de ambiente: ${emFalta.join(', ')} (ver .env.example)`);
  }

  const nivelLog = env.LOG_LEVEL ?? 'info';
  if (!NIVEIS_LOG.includes(nivelLog)) {
    throw new Error(`LOG_LEVEL inválido: ${nivelLog} (usar ${NIVEIS_LOG.join(', ')})`);
  }

  // Só PORT (não ACCOUNT_PAPI_PORT): o Kubernetes injeta <SERVICO>_PORT=tcp://… para cada Service
  const porta = env.PORT === undefined || env.PORT === '' ? 3004 : Number(env.PORT);
  if (!Number.isInteger(porta) || porta < 1 || porta > 65535) {
    throw new Error(`PORT inválido: "${env.PORT}" (inteiro entre 1 e 65535)`);
  }

  if (!/^https?:\/\/\S+$/.test(env.USER_SAPI_URL)) {
    throw new Error(`USER_SAPI_URL inválido: "${env.USER_SAPI_URL}" (ex.: http://user-sapi:3001/api/v1)`);
  }

  return {
    porta,
    nivelLog,
    chaveInterna: env.INTERNAL_API_KEY,
    userSapiUrl: env.USER_SAPI_URL,
  };
}

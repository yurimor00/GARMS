// Configuração da Account PAPI, toda a partir de variáveis de ambiente (.env local, Secrets no Kubernetes).
// Falha logo no arranque se faltar alguma obrigatória, em vez de rebentar no primeiro pedido.
// Não tem MySQL: a conta vive na BD da User SAPI, e a Account PAPI só lhe faz pedidos.
// Liga-se ao RabbitMQ para publicar user.preferences.updated (SCRUM-124).

const NIVEIS_LOG = ['error', 'warn', 'info', 'debug'];

export function lerConfig(env = process.env) {
  const emFalta = ['INTERNAL_API_KEY', 'USER_SAPI_URL', 'RABBITMQ_URL'].filter((nome) => !env[nome]);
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

  if (!/^amqps?:\/\/\S+$/.test(env.RABBITMQ_URL)) {
    // Sem mostrar o valor: o URL leva a password do RabbitMQ
    throw new Error('RABBITMQ_URL inválido (ex.: amqp://garms:<password>@rabbitmq:5672/garms)');
  }

  // Wardrobe SAPI (PER-02, foto de perfil). Opcional: sem ela, o PUT /me/avatar responde 503 e as contas vêm
  // com fotoPerfilUrl null.
  const wardrobeSapiUrl = env.WARDROBE_SAPI_URL || undefined;
  if (wardrobeSapiUrl && !/^https?:\/\/\S+$/.test(wardrobeSapiUrl)) {
    throw new Error(`WARDROBE_SAPI_URL inválido: "${wardrobeSapiUrl}" (ex.: http://wardrobe-sapi:3002/api/v1)`);
  }

  // Weather SAPI (SUG-05, só cidades com alertas). Opcional: sem ela, o PUT /me/location responde 503.
  const weatherSapiUrl = env.WEATHER_SAPI_URL || undefined;
  if (weatherSapiUrl && !/^https?:\/\/\S+$/.test(weatherSapiUrl)) {
    throw new Error(`WEATHER_SAPI_URL inválido: "${weatherSapiUrl}" (ex.: http://weather-sapi:3003/api/v1)`);
  }

  // Management API do Auth0 (PER-08, eliminar conta). Opcionais: sem elas a Account PAPI arranca na
  // mesma e só o DELETE /me responde 502 AUTH_INDISPONIVEL (com um aviso no arranque).
  const auth0Dominio = (env.AUTH0_MGMT_DOMAIN ?? '').replace(/^https?:\/\//, '').replace(/\/+$/, '');
  if (auth0Dominio && !/^[a-z0-9.-]+$/i.test(auth0Dominio)) {
    throw new Error(`AUTH0_MGMT_DOMAIN inválido: "${env.AUTH0_MGMT_DOMAIN}" (ex.: dev-xxxx.eu.auth0.com)`);
  }

  return {
    porta,
    nivelLog,
    chaveInterna: env.INTERNAL_API_KEY,
    userSapiUrl: env.USER_SAPI_URL,
    rabbitmqUrl: env.RABBITMQ_URL,
    wardrobeSapiUrl,
    weatherSapiUrl,
    auth0: {
      dominio: auth0Dominio || undefined,
      clientId: env.AUTH0_M2M_CLIENT_ID || undefined,
      clientSecret: env.AUTH0_M2M_CLIENT_SECRET || undefined,
    },
  };
}
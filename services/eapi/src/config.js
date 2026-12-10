// Configuração da EAPI, toda a partir de variáveis de ambiente (.env local, Secrets no Kubernetes).
// Falha logo no arranque se faltar alguma obrigatória, em vez de rebentar no primeiro pedido.

const NIVEIS_LOG = ['error', 'warn', 'info', 'debug'];

export function lerConfig(env = process.env) {
  const emFalta = [
    'REDIS_URL',
    'RABBITMQ_URL',
    'AUTH0_DOMAIN',
    'AUTH0_AUDIENCE',
    'ACCOUNT_PAPI_URL',
    // Obrigatória mesmo antes de a Wardrobe PAPI existir: sem ela o /me responde contadores: null
    'WARDROBE_PAPI_URL',
    // GET /catalog (WDB-02): leitura direta à Wardrobe SAPI (regra 2: leitura sem regras de negócio)
    'WARDROBE_SAPI_URL',
    // GET /weather e GET /locations (SUG-03, SUG-04): leitura direta à Weather SAPI (regra 2)
    'WEATHER_SAPI_URL',
    'INTERNAL_API_KEY',
  ].filter((nome) => !env[nome]);
  if (emFalta.length) {
    throw new Error(`Faltam variáveis de ambiente: ${emFalta.join(', ')} (ver .env.example)`);
  }

  const nivelLog = env.LOG_LEVEL ?? 'info';
  if (!NIVEIS_LOG.includes(nivelLog)) {
    throw new Error(`LOG_LEVEL inválido: ${nivelLog} (usar ${NIVEIS_LOG.join(', ')})`);
  }

  // Só o domínio (ex.: login.garms.pt): o issuer é https://<domínio>/
  const auth0Dominio = env.AUTH0_DOMAIN.replace(/^https?:\/\//, '').replace(/\/+$/, '');
  if (!/^[a-z0-9.-]+$/i.test(auth0Dominio)) {
    throw new Error(`AUTH0_DOMAIN inválido: "${env.AUTH0_DOMAIN}" (ex.: login.garms.pt)`);
  }

  // Só PORT. Não usar <SERVICO>_PORT: o Kubernetes injeta variáveis com esse nome para cada Service
  // (ex.: EAPI_PORT=tcp://10.0.0.1:3000). No compose, EAPI_PORT é só a porta publicada no PC.
  const porta = inteiro(env.PORT, 3000, 'PORT', 1, 65535);

  return {
    porta,
    nivelLog,
    redisUrl: env.REDIS_URL,
    rabbitmqUrl: env.RABBITMQ_URL,
    auth0Dominio,
    auth0Audience: env.AUTH0_AUDIENCE,
    accountPapiUrl: env.ACCOUNT_PAPI_URL,
    wardrobePapiUrl: env.WARDROBE_PAPI_URL,
    wardrobeSapiUrl: env.WARDROBE_SAPI_URL,
    weatherSapiUrl: env.WEATHER_SAPI_URL,
    chaveInterna: env.INTERNAL_API_KEY,
    // SUG-07: segredo do webhook de alertas do Tomorrow.io. Opcional: sem ele o webhook responde
    // 503 WEBHOOK_INDISPONIVEL e o resto da EAPI funciona (decisão «Segredos externos opcionais»)
    segredoWebhookAlertas: env.WEATHER_ALERT_WEBHOOK_SECRET || undefined,
    // Atrás do Traefik (e do Cloudflare) o IP do cliente vem em X-Forwarded-For.
    // Só confiar nesse cabeçalho quando há mesmo um proxy à frente (no cluster), senão pode ser falsificado.
    trustProxy: env.TRUST_PROXY ? inteiro(env.TRUST_PROXY, 0, 'TRUST_PROXY', 0, 10) : false,
    // Rate limiting (#71): pedidos por minuto e por utilizador. Uma abertura de ecrã faz 3 a 6 pedidos,
    // por isso 300 (5 por segundo seguidos) fica muito acima do uso normal.
    limitePedidosPorMinuto: inteiro(env.RATE_LIMIT_PER_MINUTE, 300, 'RATE_LIMIT_PER_MINUTE', 1, 100_000),
  };
}

function inteiro(valor, omissao, nome, minimo, maximo) {
  if (valor === undefined || valor === '') return omissao;
  const numero = Number(valor);
  if (!Number.isInteger(numero) || numero < minimo || numero > maximo) {
    throw new Error(`${nome} inválido: "${valor}" (inteiro entre ${minimo} e ${maximo})`);
  }
  return numero;
}

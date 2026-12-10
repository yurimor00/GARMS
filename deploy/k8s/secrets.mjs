// Cria (ou atualiza) os Secrets do GARMS no cluster a partir do .env da raiz.
// Os segredos nunca vão para o Git nem para o terminal: são enviados ao kubectl pelo stdin.
//
//   node deploy/k8s/secrets.mjs                 # usa ./.env
//   node deploy/k8s/secrets.mjs --env outro.env
//   node deploy/k8s/secrets.mjs --dry-run       # mostra só os nomes e as chaves, sem valores
//
// Secrets criados (namespace garms):
//   garms-redis     password
//   garms-rabbitmq  user, password
//   garms-eapi      REDIS_URL, RABBITMQ_URL (com os hosts internos do cluster: redis, rabbitmq), INTERNAL_API_KEY
//                   e, se existir no .env, WEATHER_ALERT_WEBHOOK_SECRET (webhook do Tomorrow.io, SUG-07)
//   garms-account-papi   INTERNAL_API_KEY, RABBITMQ_URL (host interno rabbitmq) e, se existirem no .env,
//                        AUTH0_MGMT_DOMAIN, AUTH0_M2M_CLIENT_ID e AUTH0_M2M_CLIENT_SECRET (DELETE /me, PER-08)
//   garms-wardrobe-papi  INTERNAL_API_KEY, RABBITMQ_URL (host interno rabbitmq)
//   garms-weather-sapi   INTERNAL_API_KEY, REDIS_URL, RABBITMQ_URL (hosts internos redis, rabbitmq);
//                        a chave também é lida pelo CronJob refresh-forecasts
//   garms-wardrobe-sapi  INTERNAL_API_KEY, MYSQL_HOST, MYSQL_USER, MYSQL_PASSWORD (BD do Azure)
//                        Opcional: só se o .env tiver AZURE_MYSQL_HOST e AZURE_MYSQL_PW_WARDROBE_SAPI;
//                        senão avisa e cria os outros na mesma.
//                        Mais SUPABASE_URL, SUPABASE_SERVICE_KEY e SUPABASE_BUCKET (fotos), se existirem.
//   garms-account-papi  INTERNAL_API_KEY
//   garms-user-sapi     INTERNAL_API_KEY, MYSQL_HOST, MYSQL_USER, MYSQL_PASSWORD (BD do Azure)
//                        Opcional, como o da Wardrobe SAPI: AZURE_MYSQL_HOST e AZURE_MYSQL_PW_USER_SAPI.
//   garms-cloudflared   TUNNEL_TOKEN, a partir de CLOUDFLARE_TUNNEL_TOKEN (opcional; necessário para o túnel)
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const NAMESPACE = 'garms';
const args = process.argv.slice(2);
const ficheiro = args.includes('--env') ? args[args.indexOf('--env') + 1] : '.env';
const simulacao = args.includes('--dry-run');

function lerEnv(caminho) {
  const valores = {};
  for (const linha of readFileSync(caminho, 'utf8').split(/\r?\n/)) {
    const m = linha.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m) continue;
    let valor = m[2];
    if (/^(['"]).*\1$/.test(valor)) valor = valor.slice(1, -1);
    valores[m[1]] = valor;
  }
  return valores;
}

const env = lerEnv(ficheiro);
const obrigatorias = [
  'REDIS_PASSWORD',
  'RABBITMQ_USER',
  'RABBITMQ_PASSWORD',
  'INTERNAL_API_KEY',
  'MYSQL_HOST',
  'MYSQL_USER',
  'MYSQL_PASSWORD',
  'MYSQL_DB_PRINCIPAL',
];
const emFalta = obrigatorias.filter((nome) => !env[nome]);
if (emFalta.length) {
  console.error(`Faltam no ${ficheiro}: ${emFalta.join(', ')} (ver .env.example)`);
  process.exit(1);
}

const cod = encodeURIComponent; // passwords com @ : / # também funcionam nos URLs
const redisUrl = `redis://:${cod(env.REDIS_PASSWORD)}@redis:6379/0`;
const rabbitmqUrl = `amqp://${cod(env.RABBITMQ_USER)}:${cod(env.RABBITMQ_PASSWORD)}@rabbitmq:5672/garms`;
const secrets = {
  'garms-redis': { password: env.REDIS_PASSWORD },
  'garms-rabbitmq': { user: env.RABBITMQ_USER, password: env.RABBITMQ_PASSWORD },
  'garms-eapi': {
    REDIS_URL: redisUrl,
    RABBITMQ_URL: rabbitmqUrl,
    INTERNAL_API_KEY: env.INTERNAL_API_KEY,
  },
  'garms-account-papi': {
    INTERNAL_API_KEY: env.INTERNAL_API_KEY,
    RABBITMQ_URL: rabbitmqUrl,
  },
  'garms-wardrobe-papi': {
    INTERNAL_API_KEY: env.INTERNAL_API_KEY,
    RABBITMQ_URL: rabbitmqUrl,
  },
  'garms-weather-sapi': {
    INTERNAL_API_KEY: env.INTERNAL_API_KEY,
    REDIS_URL: redisUrl,
    RABBITMQ_URL: rabbitmqUrl,
  },
};

// Serviços com BD: o cluster usa sempre o MySQL do Azure, cada serviço com o seu utilizador
// (database/users/). As variáveis AZURE_* são só para o cluster; as MYSQL_* do .env são do npm run dev.
const SERVICOS_COM_BD = [
  { secret: 'garms-user-sapi', utilizador: 'garms_user_sapi', password: 'AZURE_MYSQL_PW_USER_SAPI' },
  { secret: 'garms-wardrobe-sapi', utilizador: 'garms_wardrobe_sapi', password: 'AZURE_MYSQL_PW_WARDROBE_SAPI' },
];
for (const { secret, utilizador, password } of SERVICOS_COM_BD) {
  const emFaltaBd = ['AZURE_MYSQL_HOST', password].filter((nome) => !env[nome]);
  if (emFaltaBd.length) {
    console.warn(`Aviso: ${secret} não criado (faltam no ${ficheiro}: ${emFaltaBd.join(', ')}).`);
    continue;
  }
  secrets[secret] = {
    INTERNAL_API_KEY: env.INTERNAL_API_KEY,
    MYSQL_HOST: env.AZURE_MYSQL_HOST,
    MYSQL_USER: utilizador,
    MYSQL_PASSWORD: env[password],
  };
}

// Segredos de serviços externos: opcionais (o serviço arranca sem eles; só a funcionalidade falha).
// Se faltarem, avisa e não acrescenta a chave ao Secret.
const EXTERNOS = [
  { secret: 'garms-eapi', variaveis: ['WEATHER_ALERT_WEBHOOK_SECRET'] },
  // Management API do Auth0 (apagar o utilizador no DELETE /me, PER-08). Sem elas, o DELETE /me responde 502.
  { secret: 'garms-account-papi', variaveis: ['AUTH0_MGMT_DOMAIN', 'AUTH0_M2M_CLIENT_ID', 'AUTH0_M2M_CLIENT_SECRET'] },
  { secret: 'garms-wardrobe-sapi', variaveis: ['SUPABASE_URL', 'SUPABASE_SERVICE_KEY', 'SUPABASE_BUCKET'] },
];
for (const { secret, variaveis } of EXTERNOS) {
  if (!secrets[secret]) continue; // o Secret não foi criado (avisado acima)
  const emFaltaExt = variaveis.filter((nome) => !env[nome]);
  if (emFaltaExt.length) {
    console.warn(`Aviso: ${secret} sem ${emFaltaExt.join(', ')} (faltam no ${ficheiro}).`);
  }
  for (const nome of variaveis) if (env[nome]) secrets[secret][nome] = env[nome];
}

// Cloudflare Tunnel: o cloudflared lê o token de TUNNEL_TOKEN. Sem ele, o túnel não arranca
// (o resto do cluster funciona em http://localhost).
if (env.CLOUDFLARE_TUNNEL_TOKEN) {
  secrets['garms-cloudflared'] = { TUNNEL_TOKEN: env.CLOUDFLARE_TUNNEL_TOKEN };
} else {
  console.warn(`Aviso: garms-cloudflared não criado (falta CLOUDFLARE_TUNNEL_TOKEN no ${ficheiro}).`);
}

if (simulacao) {
  for (const [nome, dados] of Object.entries(secrets)) console.log(`${nome}: ${Object.keys(dados).join(', ')}`);
  process.exit(0);
}

// JSON é YAML válido: uma lista com o namespace e os Secrets, aplicada de uma vez
const lista = {
  apiVersion: 'v1',
  kind: 'List',
  items: [
    { apiVersion: 'v1', kind: 'Namespace', metadata: { name: NAMESPACE } },
    ...Object.entries(secrets).map(([nome, dados]) => ({
      apiVersion: 'v1',
      kind: 'Secret',
      type: 'Opaque',
      metadata: { name: nome, namespace: NAMESPACE, labels: { 'app.kubernetes.io/part-of': 'garms' } },
      stringData: dados,
    })),
  ],
};

const resultado = spawnSync('kubectl', ['apply', '-f', '-'], {
  input: JSON.stringify(lista),
  encoding: 'utf8',
  shell: process.platform === 'win32',
});
process.stdout.write(resultado.stdout ?? '');
process.stderr.write(resultado.stderr ?? '');
process.exit(resultado.status ?? 1);
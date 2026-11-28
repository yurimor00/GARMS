// Ligação ao MySQL (mysql2), igual em todos os serviços com base de dados:
// User SAPI, Wardrobe SAPI e Recommendation Service. Cada um liga-se com o seu utilizador MySQL
// (menor privilégio, ver database/users/).
//
// - Pool de ligações: cada pedido pede uma ligação emprestada e devolve-a; não se abre uma por pedido.
// - TLS sempre: os utilizadores dos serviços têm REQUIRE SSL. No Azure verifica-se o certificado
//   do servidor (autoridade reconhecida); no MySQL local do compose o certificado é autoassinado
//   e só se encripta (MYSQL_SSL_VERIFICAR=false).
// - Datas em UTC (convenção da BD): DATETIME ↔ Date do JavaScript sem conversões de fuso.
// - O pool liga-se "à preguiça": o serviço arranca mesmo sem a BD e o /health mostra o estado.
import mysql from 'mysql2/promise';

const LIGACOES_POR_OMISSAO = 10;

/**
 * Lê a configuração do MySQL das variáveis de ambiente. Falha logo no arranque se faltar alguma.
 * @param {Record<string, string | undefined>} env
 * @param {{ baseDados: string }} opcoes nome da variável com o schema (ex.: 'MYSQL_DB_PRINCIPAL')
 */
export function lerConfigMysql(env, { baseDados }) {
  const obrigatorias = ['MYSQL_HOST', 'MYSQL_USER', 'MYSQL_PASSWORD', baseDados];
  const emFalta = obrigatorias.filter((nome) => !env[nome]);
  if (emFalta.length) {
    throw new Error(`Faltam variáveis de ambiente: ${emFalta.join(', ')} (ver .env.example)`);
  }

  const porta = Number(env.MYSQL_PORT || 3306);
  if (!Number.isInteger(porta) || porta < 1 || porta > 65535) {
    throw new Error(`MYSQL_PORT inválido: "${env.MYSQL_PORT}"`);
  }

  const verificar = env.MYSQL_SSL_VERIFICAR ?? 'true';
  if (!['true', 'false'].includes(verificar)) {
    throw new Error(`MYSQL_SSL_VERIFICAR inválido: "${verificar}" (usar true ou false)`);
  }

  return {
    host: env.MYSQL_HOST,
    porta,
    utilizador: env.MYSQL_USER,
    password: env.MYSQL_PASSWORD,
    baseDados: env[baseDados],
    verificarCertificado: verificar === 'true',
  };
}

/**
 * @param {ReturnType<typeof lerConfigMysql> & { ligacoes?: number }} config
 * @returns {{ pool: import('mysql2/promise').Pool, verificar: () => Promise<void>, fechar: () => Promise<void> }}
 */
export function criarPoolMysql({ host, porta, utilizador, password, baseDados, verificarCertificado, ligacoes }) {
  const pool = mysql.createPool({
    host,
    port: porta,
    user: utilizador,
    password,
    database: baseDados,
    // TLS obrigatório; sem verificação só no MySQL local (certificado autoassinado)
    ssl: verificarCertificado ? { rejectUnauthorized: true } : { rejectUnauthorized: false },
    timezone: 'Z',
    charset: 'utf8mb4',
    // DECIMAL (latitude, longitude) como número e não como texto
    decimalNumbers: true,
    connectionLimit: ligacoes ?? LIGACOES_POR_OMISSAO,
    waitForConnections: true,
    queueLimit: 0,
    connectTimeout: 5000,
    enableKeepAlive: true,
  });

  return {
    pool,
    /** Para o /health: lança erro se a BD não responder. */
    async verificar() {
      await pool.query('SELECT 1');
    },
    async fechar() {
      await pool.end().catch(() => {});
    },
  };
}

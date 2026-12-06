// Configuração da Wardrobe SAPI, toda a partir de variáveis de ambiente (.env local, Secrets no Kubernetes).
// Falha logo no arranque se faltar alguma obrigatória, em vez de rebentar no primeiro pedido.
import { lerConfigMysql } from '@garms/common';

const NIVEIS_LOG = ['error', 'warn', 'info', 'debug'];

export function lerConfig(env = process.env) {
  if (!env.INTERNAL_API_KEY) {
    throw new Error('Faltam variáveis de ambiente: INTERNAL_API_KEY (ver .env.example)');
  }

  const nivelLog = env.LOG_LEVEL ?? 'info';
  if (!NIVEIS_LOG.includes(nivelLog)) {
    throw new Error(`LOG_LEVEL inválido: ${nivelLog} (usar ${NIVEIS_LOG.join(', ')})`);
  }

  // Só PORT (não WARDROBE_SAPI_PORT): o Kubernetes injeta <SERVICO>_PORT=tcp://… para cada Service
  const porta = env.PORT === undefined || env.PORT === '' ? 3002 : Number(env.PORT);
  if (!Number.isInteger(porta) || porta < 1 || porta > 65535) {
    throw new Error(`PORT inválido: "${env.PORT}" (inteiro entre 1 e 65535)`);
  }

  return {
    porta,
    nivelLog,
    chaveInterna: env.INTERNAL_API_KEY,
    // Utilizador garms_wardrobe_sapi: peças, conjuntos, histórico e eventos (+ ler o catálogo)
    mysql: lerConfigMysql(env, { baseDados: 'MYSQL_DB_PRINCIPAL' }),
    // Decisão «Segredos externos opcionais»: sem as chaves do Supabase a Wardrobe SAPI arranca na mesma,
    // o catálogo funciona sem imagens e o upload responde 503. null = sem armazenamento.
    supabase:
      env.SUPABASE_URL && env.SUPABASE_SERVICE_KEY
        ? { url: env.SUPABASE_URL, chave: env.SUPABASE_SERVICE_KEY, bucket: env.SUPABASE_BUCKET || 'fotos' }
        : null,
  };
}

// Arranque da User SAPI: lê a configuração, cria o pool do MySQL e abre a porta.
// O pool liga-se quando é preciso: se o MySQL ainda não estiver pronto, a User SAPI arranca na mesma
// e o /health responde 503 até a BD responder (readinessProbe).
import { readFileSync } from 'node:fs';
import { criarLogger, criarPoolMysql } from '@garms/common';
import { criarApp, SERVICO } from './app.js';
import { lerConfig } from './config.js';
import { criarRepositorioPreferencias } from './preferencias.js';
import { criarRepositorioUtilizadores } from './utilizadores.js';
import { criarRepositorioLimpezaFotos } from './limpezaFotos.js';
import { criarRepositorioEliminacoesConta } from './eliminacoesConta.js';

const { version: versao } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

const config = lerConfig();
const logger = criarLogger({ servico: SERVICO, nivel: config.nivelLog });

const mysql = criarPoolMysql(config.mysql);
logger.info(
  { host: config.mysql.host, baseDados: config.mysql.baseDados, verificarCertificado: config.mysql.verificarCertificado },
  'pool do MySQL criado',
);

const app = criarApp({
  logger,
  versao,
  chaveInterna: config.chaveInterna,
  utilizadores: criarRepositorioUtilizadores(mysql.pool),
  preferencias: criarRepositorioPreferencias(mysql.pool),
  limpezaFotos: criarRepositorioLimpezaFotos(mysql.pool),
  eliminacoesConta: criarRepositorioEliminacoesConta(mysql.pool),
  verificacoes: { mysql: () => mysql.verificar() },
});

const servidor = app.listen(config.porta, () => {
  logger.info({ porta: config.porta, versao }, 'User SAPI a escutar');
});

// Encerramento limpo (SIGTERM do Kubernetes/Docker): acaba os pedidos em curso e fecha o pool.
let aEncerrar = false;
async function encerrar(sinal) {
  if (aEncerrar) return;
  aEncerrar = true;
  logger.info({ sinal }, 'a encerrar');
  setTimeout(() => process.exit(1), 10000).unref();

  servidor.close();
  await mysql.fechar();
  logger.info('encerrada');
  process.exit(0);
}
process.on('SIGTERM', encerrar);
process.on('SIGINT', encerrar);

process.on('unhandledRejection', (erro) => logger.error({ err: erro }, 'promessa rejeitada sem tratamento'));

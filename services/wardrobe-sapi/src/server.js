// Arranque da Wardrobe SAPI: lê a configuração, cria o pool do MySQL e abre a porta.
// O pool liga-se quando é preciso: se o MySQL ainda não estiver pronto, a Wardrobe SAPI arranca na mesma
// e o /health responde 503 até a BD responder (readinessProbe).
import { readFileSync } from 'node:fs';
import { criarLogger, criarPoolMysql } from '@garms/common';
import { criarApp, SERVICO } from './app.js';
import { criarRepositorioCatalogo } from './catalogo.js';
import { lerConfig } from './config.js';
import { criarRepositorioContadores } from './contadores.js';
import { criarRepositorioExportacao } from './exportacao.js';
import { criarFotosSemArmazenamento, criarFotosSupabase } from './fotos.js';
import { protegerFotosComContaAtiva } from './protecaoUploads.js';
import { criarRepositorioUploadsPendentes, criarServicoLimpezaUploads } from './uploadsPendentes.js';
import { criarRepositorioPecas } from './pecas.js';
import { criarRepositorioConjuntos } from './conjuntos.js';
import { criarRepositorioRegistosUso } from './registosUso.js';

const { version: versao } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

const config = lerConfig();
const logger = criarLogger({ servico: SERVICO, nivel: config.nivelLog });

const mysql = criarPoolMysql(config.mysql);
logger.info(
  { host: config.mysql.host, baseDados: config.mysql.baseDados, verificarCertificado: config.mysql.verificarCertificado },
  'pool do MySQL criado',
);

// Regra 6: só a Wardrobe SAPI fala com o bucket. Sem chaves, arranca sem armazenamento (upload = 503).
let fotos;
if (config.supabase) {
  fotos = criarFotosSupabase(config.supabase);
  logger.info({ bucket: config.supabase.bucket }, 'fotos no Supabase Storage');
} else {
  fotos = criarFotosSemArmazenamento();
  logger.warn('sem SUPABASE_URL/SUPABASE_SERVICE_KEY: as peças ficam sem imagens e o envio de fotos responde 503');
}

// SCRUM-49: diário durável de cada tentativa de escrita no Storage.
const diarioUploads = criarRepositorioUploadsPendentes(mysql.pool);
const limpezaUploads = criarServicoLimpezaUploads({ repositorio: diarioUploads, fotos, logger });

const app = criarApp({
  logger,
  versao,
  chaveInterna: config.chaveInterna,
  catalogo: criarRepositorioCatalogo(mysql.pool),
  pecas: criarRepositorioPecas(mysql.pool),
  conjuntos: criarRepositorioConjuntos(mysql.pool),
  registosUso: criarRepositorioRegistosUso(mysql.pool),
  // Provisório até ao SCRUM-120 (Supabase Storage)
  // SCRUM-49: os uploads mantêm um bloqueio partilhado da conta até o Storage terminar.
  // O registo da eliminação adquire FOR UPDATE sobre a mesma linha e espera por uploads em curso.
  fotos: protegerFotosComContaAtiva(fotos, mysql.pool, { diario: diarioUploads }),
  limpezaUploads,
  contadores: criarRepositorioContadores(mysql.pool),
  exportacao: criarRepositorioExportacao(mysql.pool),
  verificacoes: { mysql: () => mysql.verificar() },
});

const servidor = app.listen(config.porta, () => {
  logger.info({ porta: config.porta, versao }, 'Wardrobe SAPI a escutar');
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

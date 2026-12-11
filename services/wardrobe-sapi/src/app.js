// Monta a aplicação Express da Wardrobe SAPI. Não liga a nada nem abre portas: recebe as dependências,
// para os testes poderem criar a app com uma BD falsa.
import express from 'express';
import {
  correlationIdMiddleware,
  exigirChaveInterna,
  registoPedidos,
  rotaInexistente,
  rotasHealth,
  tratarErros,
} from '@garms/common';
import { rotasCatalogo } from './rotas/catalogo.js';
import { rotasContadores } from './rotas/contadores.js';
import { rotasExportacao } from './rotas/exportacao.js';
import { rotasFotos } from './rotas/fotos.js';
import { rotasLimpezaUploads } from './rotas/limpezaUploads.js';
import { rotasPecas } from './rotas/pecas.js';
import { rotasConjuntos } from './rotas/conjuntos.js';
import { rotasRegistosUso } from './rotas/registosUso.js';

export const SERVICO = 'wardrobe-sapi';

/**
 * @param {{
 *   logger: import('pino').Logger,
 *   chaveInterna: string,
 *   catalogo: ReturnType<typeof import('./catalogo.js').criarRepositorioCatalogo>,
 *   pecas: ReturnType<typeof import('./pecas.js').criarRepositorioPecas>,
 *   fotos: ReturnType<typeof import('./fotos.js').criarFotosSupabase>,
 *   contadores: ReturnType<typeof import('./contadores.js').criarRepositorioContadores>,
 *   exportacao?: ReturnType<typeof import('./exportacao.js').criarRepositorioExportacao>,
 *   versao?: string,
 *   verificacoes?: Record<string, () => Promise<unknown>>,
 * }} opcoes
 */
export function criarApp({
  logger,
  chaveInterna,
  catalogo,
  pecas,
  fotos,
  limpezaUploads,
  conjuntos,
  registosUso,
  contadores,
  exportacao,
  versao,
  verificacoes = {},
}) {
  const app = express();
  app.disable('x-powered-by');

  // Ordem importa: primeiro o correlationId (vem da EAPI pela Wardrobe PAPI), para estar em todos os logs
  app.use(correlationIdMiddleware());
  app.use(registoPedidos(logger));

  // Os health checks ficam antes da chave interna: as probes do Kubernetes não a enviam
  app.use(rotasHealth({ servico: SERVICO, versao, verificacoes, logger }));

  // Regra 1: serviço interno, todos os pedidos exigem X-Internal-Api-Key (401 NAO_AUTORIZADO)
  app.use(exigirChaveInterna(chaveInterna));
  app.use(express.json({ limit: '100kb' }));

  // Rotas do contrato (contracts/wardrobe-sapi.yaml). O /photos recebe multipart, que o express.json
  // acima ignora (só lê application/json): quem abre o ficheiro é o receberImagem() da rota.
  app.use('/api/v1', rotasFotos(fotos));
  if (limpezaUploads) app.use('/api/v1', rotasLimpezaUploads(limpezaUploads));
  app.use('/api/v1', rotasCatalogo(catalogo));
  app.use('/api/v1', rotasPecas(pecas, fotos));
  app.use('/api/v1', rotasConjuntos(conjuntos, fotos));
    app.use('/api/v1', rotasRegistosUso(registosUso, fotos));
  app.use('/api/v1', rotasContadores(contadores));
  app.use('/api/v1', rotasExportacao(exportacao, fotos));

  app.use(rotaInexistente());
  app.use(tratarErros(logger));
  return app;
}

// Monta a aplicação Express da User SAPI. Não liga a nada nem abre portas: recebe as dependências,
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

export const SERVICO = 'user-sapi';

/**
 * @param {{
 *   logger: import('pino').Logger,
 *   chaveInterna: string,
 *   versao?: string,
 *   verificacoes?: Record<string, () => Promise<unknown>>,
 * }} opcoes
 */
export function criarApp({ logger, chaveInterna, versao, verificacoes = {} }) {
  const app = express();
  app.disable('x-powered-by');

  // Ordem importa: primeiro o correlationId (vem da EAPI pela Account PAPI), para estar em todos os logs
  app.use(correlationIdMiddleware());
  app.use(registoPedidos(logger));

  // Os health checks ficam antes da chave interna: as probes do Kubernetes não a enviam
  app.use(rotasHealth({ servico: SERVICO, versao, verificacoes, logger }));

  // Regra 1: serviço interno, todos os pedidos exigem X-Internal-Api-Key (401 NAO_AUTORIZADO)
  app.use(exigirChaveInterna(chaveInterna));
  app.use(express.json({ limit: '100kb' }));

  // Rotas do contrato (contracts/user-sapi.yaml): entram no passo 4
  const api = express.Router();
  app.use('/api/v1', api);

  app.use(rotaInexistente());
  app.use(tratarErros(logger));
  return app;
}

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
import { rotasPreferencias } from './rotas/preferencias.js';
import { rotasUtilizadores } from './rotas/utilizadores.js';
import { rotasLimpezaFotos } from './rotas/limpezaFotos.js';
import { rotasEliminacoesConta } from './rotas/eliminacoesConta.js';

export const SERVICO = 'user-sapi';

/**
 * @param {{
 *   logger: import('pino').Logger,
 *   chaveInterna: string,
 *   utilizadores: ReturnType<typeof import('./utilizadores.js').criarRepositorioUtilizadores>,
 *   preferencias: ReturnType<typeof import('./preferencias.js').criarRepositorioPreferencias>,
 *   limpezaFotos?: ReturnType<typeof import('./limpezaFotos.js').criarRepositorioLimpezaFotos> | null,
 *   eliminacoesConta?: ReturnType<typeof import('./eliminacoesConta.js').criarRepositorioEliminacoesConta> | null,
 *   versao?: string,
 *   verificacoes?: Record<string, () => Promise<unknown>>,
 * }} opcoes
 */
export function criarApp({ logger, chaveInterna, utilizadores, preferencias, limpezaFotos = null, eliminacoesConta = null, versao, verificacoes = {} }) {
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

  // Rotas do contrato (contracts/user-sapi.yaml)
  app.use('/api/v1', rotasUtilizadores(utilizadores));
  app.use('/api/v1', rotasPreferencias(preferencias));
  // SCRUM-49: tarefas internas de limpeza de fotografias.
  // Registadas após exigirChaveInterna.
  if (limpezaFotos) {
    app.use('/api/v1', rotasLimpezaFotos(limpezaFotos));
  }

  // SCRUM-49: registo interno de eliminacoes de contas.
  // Protegido pela chave interna, tal como as restantes rotas.
  if (eliminacoesConta) {
    app.use('/api/v1', rotasEliminacoesConta({ eliminacoesConta }));
  }

  app.use(rotaInexistente());
  app.use(tratarErros(logger));
  return app;
}

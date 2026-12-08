// Monta a aplicação Express da EAPI. Não liga a nada nem abre portas: recebe as dependências,
// para os testes poderem criar a app com verificações falsas.
import express from 'express';
import {
  correlationIdMiddleware,
  registoPedidos,
  rotasHealth,
  rotaInexistente,
  tratarErros,
} from '@garms/common';

export const SERVICO = 'eapi';

/**
 * @param {{
 *   logger: import('pino').Logger,
 *   autenticar: import('express').RequestHandler[],
 *   versao?: string,
 *   verificacoes?: Record<string, () => Promise<unknown>>,
 *   trustProxy?: number | false,
 *   rotas?: import('express').Router[],
 *   webhooks?: import('express').Router[],
 * }} opcoes
 *   autenticar: validação do token e resolução do utilizador (ACC-01), aplicadas a todo o /api/v1.
 *   É obrigatório: a EAPI não arranca com a API sem autenticação.
 *   rotas: as rotas do contrato (ex.: rotasMe), montadas no /api/v1 depois da autenticação. Recebem as
 *   dependências já criadas (clientes das PAPIs, cache), por isso a app não sabe a que serviços falam.
 *   webhooks: rotas chamadas por sistemas externos (ex.: alertas do Tomorrow.io, SUG-07). Não usam o token do
 *   Auth0 (cada uma confirma a sua assinatura) e leem o corpo em bruto, por isso entram antes do express.json.
 */
export function criarApp({ logger, autenticar, versao, verificacoes = {}, trustProxy = false, rotas = [], webhooks = [] }) {
  if (!Array.isArray(autenticar) || autenticar.length === 0) {
    throw new Error('criarApp: falta a autenticação do /api/v1');
  }
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', trustProxy);

  // Ordem importa: primeiro o correlationId, para estar em todas as linhas de log
  app.use(correlationIdMiddleware());
  app.use(registoPedidos(logger));
  for (const webhook of webhooks) app.use(webhook);
  app.use(express.json({ limit: '1mb' }));

  app.use(rotasHealth({ servico: SERVICO, versao, verificacoes, logger }));

  // API pública (contracts/openapi.yaml). Todo o /api/v1 exige o access token do Auth0:
  // sem token, até uma rota que não existe responde 401 (não se revela o que existe).
  // As rotas entram depois da autenticação, por episódio: /me, /pieces, /outfits, /today, ...
  // O webhook de alertas (assinatura própria, não token) já foi montado antes, em `webhooks`.
  const api = express.Router();
  api.use(...autenticar);
  for (const rota of rotas) api.use(rota);
  app.use('/api/v1', api);

  app.use(rotaInexistente());
  app.use(tratarErros(logger));
  return app;
}

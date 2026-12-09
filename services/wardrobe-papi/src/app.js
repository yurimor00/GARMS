// Monta a aplicação Express da Wardrobe PAPI. Não liga a nada nem abre portas: recebe as dependências,
// para os testes poderem criar a app com uma Wardrobe SAPI e um RabbitMQ falsos.
import express from 'express';
import {
  correlationIdMiddleware,
  exigirChaveInterna,
  registoPedidos,
  rotaInexistente,
  rotasHealth,
  tratarErros,
} from '@garms/common';
import { criarServicoPecas } from './pecas.js';
import { rotasFotos } from './rotas/fotos.js';
import { criarServicoConjuntos} from './conjuntos.js'
import { rotasPecas } from './rotas/pecas.js';
import { rotasConjuntos} from './rotas/conjuntos.js'
import { criarServicoRegistosUso } from './registosUso.js';
import { rotasRegistosUso } from './rotas/registosUso.js';
import { rotasResumos } from './rotas/resumos.js';
import { exigirIdUtilizador } from './validacao.js';

export const SERVICO = 'wardrobe-papi';

/**
 * @param {{
 *   logger: import('pino').Logger,
 *   chaveInterna: string,
 *   wardrobeSapi: ReturnType<typeof import('./wardrobeSapi.js').criarClienteWardrobeSapi>,
 *   eventos: { publicarSemFalhar: (tipo: string, evento: object) => Promise<object | null> },
 *   versao?: string,
 * }} opcoes
 *   eventos: a ligação ao RabbitMQ do @garms/common (ou uma falsa nos testes)
 */
export function criarApp({ logger, chaveInterna, wardrobeSapi, eventos, versao }) {
  const app = express();
  app.disable('x-powered-by');

  // Primeiro o correlationId (vem da EAPI), para estar em todos os logs, nos pedidos à Wardrobe SAPI
  // e nos eventos
  app.use(correlationIdMiddleware());
  app.use(registoPedidos(logger));

  // Health checks antes da chave interna (as probes do Kubernetes não a enviam). Sem verificações, de
  // propósito:
  // - a Wardrobe SAPI tem o seu próprio /health; se ela cair, as réplicas da PAPI não devem sair todas
  //   do load balancer (respondem 503 nos pedidos que precisam dela);
  // - o RabbitMQ também não: se ele cair, as escritas continuam (o evento falhado fica num `error` no
  //   log, decisão do SCRUM-121), por isso não faz sentido tirar a PAPI do ar.
  app.use(rotasHealth({ servico: SERVICO, versao, logger }));

  // Regra 1: serviço interno, todos os pedidos exigem X-Internal-Api-Key (401 NAO_AUTORIZADO)
  app.use(exigirChaveInterna(chaveInterna));
  app.use(express.json({ limit: '100kb' }));

  // Regra 3: todas as rotas são em nome de um utilizador, que vem da EAPI em X-User-Id
  const api = express.Router();
  api.use(exigirIdUtilizador());
  // Rotas do contrato (contracts/wardrobe-papi.yaml)
  api.use(rotasResumos(wardrobeSapi));
  api.use(rotasFotos(wardrobeSapi));
  api.use(rotasPecas(criarServicoPecas({ wardrobeSapi, eventos })));
  api.use(rotasConjuntos(criarServicoConjuntos({ wardrobeSapi, eventos })));
  api.use(rotasRegistosUso(criarServicoRegistosUso({ wardrobeSapi, eventos })));

  app.use('/api/v1', api);

  app.use(rotaInexistente());
  app.use(tratarErros(logger));
  return app;
}

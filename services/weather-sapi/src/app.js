// Monta a aplicação Express da Weather SAPI. Não liga a nada nem abre portas: recebe as dependências,
// para os testes poderem criar a app com um Open-Meteo, um Redis e um RabbitMQ falsos.
import express from 'express';
import {
  correlationIdMiddleware,
  exigirChaveInterna,
  registoPedidos,
  rotaInexistente,
  rotasHealth,
  tratarErros,
} from '@garms/common';
import { rotasMeteorologia } from './rotas.js';

export const SERVICO = 'weather-sapi';

/**
 * @param {{
 *   logger: import('pino').Logger,
 *   chaveInterna: string,
 *   meteorologia: ReturnType<typeof import('./meteorologia.js').criarServicoMeteorologia>,
 *   alertas: ReturnType<typeof import('./alertas.js').criarServicoAlertas>,
 *   cobertura: ReturnType<typeof import('./cobertura.js').criarCobertura>,
 *   versao?: string,
 * }} opcoes
 */
export function criarApp({ logger, chaveInterna, meteorologia, alertas, cobertura, versao }) {
  const app = express();
  app.disable('x-powered-by');

  app.use(correlationIdMiddleware());
  app.use(registoPedidos(logger));

  // Health checks antes da chave interna (as probes do Kubernetes não a enviam). Sem verificações, de
  // propósito: o Redis é só aceleração (sem ele a previsão vem do Open-Meteo) e o RabbitMQ só serve o job
  // e o consumidor. Se o /health dependesse deles, uma falha do Redis tirava todas as réplicas do load
  // balancer e a meteorologia ficava em baixo sem precisar (decisão «Meteorologia sem cache se o Redis
  // falhar»). O Open-Meteo também não: é externo e cada pedido já responde 503 se ele falhar.
  app.use(rotasHealth({ servico: SERVICO, versao, logger }));

  // Regra 1: serviço interno, todos os pedidos exigem X-Internal-Api-Key (401 NAO_AUTORIZADO)
  app.use(exigirChaveInterna(chaveInterna));
  // Corpo JSON só no POST /alerts (o corpo do Tomorrow.io que a EAPI reencaminha)
  app.use(express.json({ limit: '1mb' }));
  app.use('/api/v1', rotasMeteorologia(meteorologia, alertas, cobertura));

  app.use(rotaInexistente());
  app.use(tratarErros(logger));
  return app;
}

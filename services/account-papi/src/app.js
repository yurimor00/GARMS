// Monta a aplicação Express da Account PAPI. Não liga a nada nem abre portas: recebe as dependências,
// para os testes poderem criar a app com uma User SAPI falsa.
import express from 'express';
import {
  correlationIdMiddleware,
  exigirChaveInterna,
  registoPedidos,
  rotaInexistente,
  rotasHealth,
  tratarErros,
} from '@garms/common';
import { criarClienteAuth0 } from './auth0.js';
import { criarServicoContas } from './contas.js';
import { criarServicoPreferencias } from './preferencias.js';
import { rotasContas } from './rotas/contas.js';
import { rotasMe } from './rotas/me.js';
import { criarServicoLimpezaFotos } from './limpezaFotos.js';
import { rotasLimpezaFotos } from './rotas/limpezaFotos.js';
import { criarServicoEliminacoesConta } from './eliminacoesConta.js';
import { rotasEliminacoesConta } from './rotas/eliminacoesConta.js';

export const SERVICO = 'account-papi';

/**
 * @param {{
 *   logger: import('pino').Logger,
 *   chaveInterna: string,
 *   userSapi: ReturnType<typeof import('./userSapi.js').criarClienteUserSapi>,
 *   eventos: {
 *     publicarSemFalhar: (tipo: string, evento: object) => Promise<object | null>,
 *     publicar?: (tipo: string, evento: object) => Promise<object>,
 *   },
 *   auth0?: ReturnType<typeof import('./auth0.js').criarClienteAuth0>,
 *   wardrobeSapi?: ReturnType<typeof import('./wardrobeSapi.js').criarClienteWardrobeSapi> | null,
 *   weatherSapi?: ReturnType<typeof import('./weatherSapi.js').criarClienteWeatherSapi> | null,
 *   versao?: string,
 * }} opcoes
 *   auth0: Management API do Auth0, só para a eliminação da conta (PER-08). Sem ela, o DELETE /me responde 502.
 *   wardrobeSapi: só para a foto de perfil (PER-02). Sem ela, o PUT /me/avatar responde 503 e fotoPerfilUrl vem a null.
 *   weatherSapi: só para a localização (SUG-05, cidade com alertas mais próxima). Sem ela, o PUT /me/location responde 503.
 */
export function criarApp({
                           logger,
                           chaveInterna,
                           userSapi,
                           eventos,
                           auth0 = criarClienteAuth0({}),
                           wardrobeSapi = null,
                           weatherSapi = null,
                           versao,
                         }) {
  const app = express();
  app.disable('x-powered-by');

  // Primeiro o correlationId (vem da EAPI), para estar em todos os logs e seguir para a User SAPI
  app.use(correlationIdMiddleware());
  app.use(registoPedidos(logger));

  // Health checks antes da chave interna (as probes do Kubernetes não a enviam).
  // Sem verificações: a Account PAPI não tem BD, Redis nem RabbitMQ (por agora). A User SAPI não se
  // verifica de propósito: se ela cair, as réplicas da Account PAPI não devem sair todas do load
  // balancer; respondem 503 nos pedidos que precisam dela, e a User SAPI tem o seu próprio /health.
  app.use(rotasHealth({ servico: SERVICO, versao, logger }));

  // Regra 1: serviço interno, todos os pedidos exigem X-Internal-Api-Key (401 NAO_AUTORIZADO)
  app.use(exigirChaveInterna(chaveInterna));
  app.use(express.json({ limit: '100kb' }));

  // Rotas do contrato (contracts/account-papi.yaml)
  const contas = criarServicoContas(userSapi, { auth0, eventos, wardrobeSapi, logger });
  app.use('/api/v1', rotasContas(contas));
  app.use('/api/v1', rotasMe({ contas, preferencias: criarServicoPreferencias({ userSapi, weatherSapi, eventos }) }));

  // SCRUM-49: execução periódica de tarefas de limpeza.
  // Esta rota está protegida pelo middleware exigirChaveInterna.
  const limpezaFotos = criarServicoLimpezaFotos({
    userSapi,
    wardrobeSapi,
    logger,
  });

  app.use('/api/v1', rotasLimpezaFotos(limpezaFotos));

  // SCRUM-49: recuperacao de eliminacoes pendentes.
  // Endpoint interno, protegido por exigirChaveInterna acima.
  const eliminacoesConta = criarServicoEliminacoesConta({
    userSapi,
    auth0,
    eventos,
    logger,
  });
  app.use('/api/v1', rotasEliminacoesConta(eliminacoesConta));

  app.use(rotaInexistente());
  app.use(tratarErros(logger));
  return app;
}

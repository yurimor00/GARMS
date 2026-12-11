// SCRUM-49: guarda central de conta ativa na EAPI.
// A cache Redis sub -> idUtilizador nao e prova de que uma conta continua ativa.
// A Account PAPI consulta a User SAPI, que oculta contas com eliminacao pendente.
// Sem cache de estados: todos os pedidos verificam a fonte autoritativa.
import { naoAutenticado, servicoIndisponivel } from '@garms/common';

const MENSAGEM_CONTA_INATIVA = 'A conta já não está ativa. Inicie sessão novamente.';
const MENSAGEM_VERIFICACAO = 'Não foi possível confirmar o estado da conta. Tente daqui a pouco.';

/**
 * @param {{
 *   accountPapi: { obterConta: (idUtilizador: number) => Promise<object | null> },
 *   cache: { apagar: (authSub: string) => Promise<void> }
 * }} dependencias
 */
export function criarProtecaoContaAtiva({ accountPapi, cache }) {
  if (typeof accountPapi?.obterConta !== 'function' || typeof cache?.apagar !== 'function') {
    throw new Error('Protecao de conta ativa: dependencias obrigatorias em falta.');
  }

  /** Usada tanto no REST como no handshake do WebSocket. */
  async function verificar({ idUtilizador, authSub, log }) {
    if (!Number.isSafeInteger(idUtilizador) || idUtilizador < 1 ||
        typeof authSub !== 'string' || authSub.length === 0) {
      throw naoAutenticado();
    }

    // Nao confiar na chave Redis, mesmo com TTL valido.
    // Erros 503 da Account PAPI sao propagados: nunca autorizar por falha da consulta.
    const conta = await accountPapi.obterConta(idUtilizador);
    if (conta === null) {
      // A conta desapareceu OU esta pendente de eliminacao: remover a associacao antiga.
      // Uma falha do Redis nao pode transformar a recusa em autorizacao.
      try {
        await cache.apagar(authSub);
      } catch (erro) {
        log?.warn({ causa: erro?.message }, 'falha a limpar cache de conta inativa');
      }
      throw naoAutenticado(MENSAGEM_CONTA_INATIVA);
    }

    // Corpo inesperado ou identidade divergente: falhar fechado, mas nao apagar a cache
    // (nao temos prova de que a conta foi eliminada).
    if (conta?.idUtilizador !== idUtilizador) {
      log?.warn({ idUtilizador }, 'resposta inconsistente ao verificar conta ativa');
      throw servicoIndisponivel(MENSAGEM_VERIFICACAO);
    }
    return idUtilizador;
  }

  /** Middleware colocado depois de validarToken e resolverUtilizador, antes de TODAS as rotas /api/v1. */
  function middleware(req, res, next) {
    verificar({
      idUtilizador: req.idUtilizador,
      authSub: req.auth?.payload?.sub,
      log: req.log,
    }).then(() => next(), next);
  }

  return { verificar, middleware };
}

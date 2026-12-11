
import express from 'express';
import { ErroApi, validacao } from '@garms/common';

import {
  validarAuthSub,
  validarIdUtilizador,
} from '../validacao.js';

/**
 * SCRUM-49: rotas internas para eliminacoes de contas.
 *
 * A autenticacao por chave interna deve ser aplicada
 * pela app.js antes de montar este router.
 *
 * @param {{
 *   eliminacoesConta: ReturnType<
 *     typeof import('../eliminacoesConta.js').criarRepositorioEliminacoesConta
 *   >
 * }} dependencias
 */

const FORMATO_UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function validarReservaToken(corpo) {
  const token = corpo?.reservaToken;

  if (typeof token !== 'string' || !FORMATO_UUID.test(token)) {
    throw validacao([
      {
        campo: 'reservaToken',
        erro: 'tem de ser um UUID valido',
      },
    ]);
  }

  return token;
}

export function rotasEliminacoesConta({ eliminacoesConta }) {
  const router = express.Router();

  /**
   * POST /jobs/account-deletions/:idUtilizador/register
   *
   * Regista a intencao de eliminacao antes de contactar
   * o Auth0.
   *
   * A operacao e idempotente.
   * Nao devolve o authSub na resposta.
   */
  router.post(
    '/jobs/account-deletions/:idUtilizador/register',
    async (req, res) => {
      const idUtilizador = validarIdUtilizador(
        req.params.idUtilizador,
      );

      const authSub = validarAuthSub(req.body ?? {});

      const resultado = await eliminacoesConta.registar(
        idUtilizador,
        authSub,
      );

      res.status(200).json(resultado);
    },
  );



  /**
   * Reclama uma eliminacao pendente.
   *
   * O authSub e devolvido exclusivamente a servicos internos
   * autenticados, nunca diretamente ao cliente da aplicacao.
   */
  router.post('/jobs/account-deletions/claim', async (req, res) => {
    const tarefa = await eliminacoesConta.reclamar();

    if (!tarefa) {
      return res.status(204).end();
    }

    return res.status(200).json(tarefa);
  });

  /**
   * Conclui a eliminacao apenas com uma reserva valida.
   * O repositorio tambem confirma que o utilizador
   * ja nao existe no MySQL.
   */
  router.post(
    '/jobs/account-deletions/:idUtilizador/complete',
    async (req, res) => {
      const idUtilizador = validarIdUtilizador(
        req.params.idUtilizador,
      );

      const reservaToken = validarReservaToken(req.body);

      const concluida = await eliminacoesConta.concluir(
        idUtilizador,
        reservaToken,
      );

      if (!concluida) {
        throw new ErroApi(
          409,
          'RESERVA_INVALIDA',
          'A eliminacao nao pode ser concluida com esta reserva.',
        );
      }

      return res.status(204).end();
    },
  );

  /**
   * Reagenda uma eliminacao que nao foi possivel concluir.
   * O repositorio aplica o atraso exponencial.
   */
  router.post(
    '/jobs/account-deletions/:idUtilizador/retry',
    async (req, res) => {
      const idUtilizador = validarIdUtilizador(
        req.params.idUtilizador,
      );

      const reservaToken = validarReservaToken(req.body);

      const reagendada = await eliminacoesConta.reagendar(
        idUtilizador,
        reservaToken,
      );

      if (!reagendada) {
        throw new ErroApi(
          409,
          'RESERVA_INVALIDA',
          'A eliminacao nao pode ser reagendada com esta reserva.',
        );
      }

      return res.status(204).end();
    },
  );

  return router;
}

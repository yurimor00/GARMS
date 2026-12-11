
import express from 'express';
import { ErroApi } from '@garms/common';
import { validarIdUtilizador } from '../validacao.js';

const FORMATO_UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function validarReservaToken(corpo) {
  const token = corpo?.reservaToken;

  if (typeof token !== 'string' || !FORMATO_UUID.test(token)) {
    throw new ErroApi(
      422,
      'DADOS_INVALIDOS',
      'O token de reserva é inválido.',
    );
  }

  return token;
}

/**
 * SCRUM-49: operações internas para recuperação de fotografias.
 *
 * Estas rotas devem ser montadas depois do middleware
 * exigirChaveInterna, nunca expostas diretamente na EAPI.
 */
export function rotasLimpezaFotos(limpezaFotos) {
  const router = express.Router();

  // Reclama atomicamente a próxima tarefa disponível.
  // 200: tarefa reclamada; 204: não existem tarefas elegíveis.
  router.post('/jobs/photo-cleanups/claim', async (_req, res) => {
    const tarefa = await limpezaFotos.reclamar();

    if (!tarefa) {
      return res.status(204).end();
    }

    return res.status(200).json(tarefa);
  });

  // Confirma que as fotografias foram eliminadas.
  // Só o processador com o token correto pode concluir.
  router.post('/jobs/photo-cleanups/:idUtilizador/complete', async (req, res) => {
    const id = validarIdUtilizador(req.params.idUtilizador);
    const token = validarReservaToken(req.body);

    const concluida = await limpezaFotos.concluir(id, token);

    if (!concluida) {
      throw new ErroApi(
        409,
        'RESERVA_INVALIDA',
        'A tarefa já não pertence a esta reserva.',
      );
    }

    return res.status(204).end();
  });

  // Regista a falha e disponibiliza a tarefa para nova tentativa.
  router.post('/jobs/photo-cleanups/:idUtilizador/retry', async (req, res) => {
    const id = validarIdUtilizador(req.params.idUtilizador);
    const token = validarReservaToken(req.body);

    const reagendada = await limpezaFotos.reagendar(id, token);

    if (!reagendada) {
      throw new ErroApi(
        409,
        'RESERVA_INVALIDA',
        'A tarefa já não pertence a esta reserva.',
      );
    }

    return res.status(204).end();
  });

  return router;
}

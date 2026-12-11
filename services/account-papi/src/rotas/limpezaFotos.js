
import express from 'express';

/**
 * SCRUM-49: endpoint interno de recuperação de fotografias.
 *
 * Deve ser registado depois de exigirChaveInterna.
 * O CronJob chama este endpoint periodicamente.
 */
export function rotasLimpezaFotos(limpezaFotos) {
  const router = express.Router();

  router.post('/jobs/photo-cleanups/run', async (_req, res) => {
    const resumo = await limpezaFotos.executarLote();

    return res.status(200).json(resumo);
  });

  return router;
}

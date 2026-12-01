// Rota dos contadores da Wardrobe SAPI (contracts/wardrobe-sapi.yaml, GET /stats).
import express from 'express';
import { validarIdUtilizador } from '../validacao.js';

/**
 * @param {ReturnType<typeof import('../contadores.js').criarRepositorioContadores>} contadores
 */
export function rotasContadores(contadores) {
  const router = express.Router();

  // ACC-04, PER-04 (pela Wardrobe PAPI): peças, conjuntos, usos e favoritos. 200 | 422
  router.get('/stats', async (req, res) => {
    res.json(await contadores.obter(validarIdUtilizador(req.query)));
  });

  return router;
}

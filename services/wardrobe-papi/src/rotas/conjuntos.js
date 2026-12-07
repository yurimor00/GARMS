// Rotas dos conjuntos da Wardrobe PAPI (contracts/wardrobe-papi.yaml). Validam o pedido, chamam
// as regras (src/conjuntos.js) e respondem. O utilizador vem sempre do X-User-Id (req.idUtilizador).
import express from 'express';
import { validarConjuntoCriar } from '../validacao.js';

/**
 * @param {ReturnType<typeof import('../conjuntos.js').criarServicoConjuntos>} conjuntos
 */
export function rotasConjuntos(conjuntos) {
  const router = express.Router();

  // OTF-03: cria conjunto, valida peças e publica wardrobe.outfit.changed. 201 | 404 | 422
  router.post('/outfits', async (req, res) => {
    res.status(201).json(await conjuntos.criar(req.idUtilizador, validarConjuntoCriar(req.body)));
  });

  return router;
}
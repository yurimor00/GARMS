// Rotas dos resumos da Wardrobe PAPI (contracts/wardrobe-papi.yaml). As duas leem o mesmo GET /stats da
// Wardrobe SAPI e devolvem só a parte que o contrato de cada uma pede.
import express from 'express';

/**
 * @param {ReturnType<typeof import('../wardrobeSapi.js').criarClienteWardrobeSapi>} wardrobeSapi
 */
export function rotasResumos(wardrobeSapi) {
  const router = express.Router();

  // ACC-04 (GET /me da EAPI): contadores de peças (sem eliminadas), conjuntos e usos. 200
  router.get('/summary', async (req, res) => {
    const { pecas, conjuntos, usos } = await wardrobeSapi.contadores(req.idUtilizador);
    res.json({ pecas, conjuntos, usos });
  });

  // PER-04 (perfil): quantas peças e quantos conjuntos são favoritos. 200
  router.get('/favourites/summary', async (req, res) => {
    const { favoritos } = await wardrobeSapi.contadores(req.idUtilizador);
    res.json(favoritos);
  });

  return router;
}

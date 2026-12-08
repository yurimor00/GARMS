// Rotas dos resumos da Wardrobe PAPI (contracts/wardrobe-papi.yaml). /summary e /favourites/summary leem o
// mesmo GET /stats da Wardrobe SAPI e devolvem só a parte que o contrato de cada uma pede. /export
// (PER-07) encaminha o GET /export da Wardrobe SAPI.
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

  // PER-07 (exportação RGPD): peças, conjuntos, histórico e eventos do utilizador do X-User-Id. 200 | 503
  router.get('/export', async (req, res) => {
    res.json(await wardrobeSapi.exportar(req.idUtilizador));
  });

  return router;
}
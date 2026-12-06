// GET /api/v1/catalog (WDB-02). Contrato: contracts/openapi.yaml, getCatalog.
// Leitura direta à Wardrobe SAPI (regra 2), com cache de 1 h (ver catalogo.js). 200 | 503
import express from 'express';

/** @param {{ catalogo: ReturnType<typeof import('../catalogo.js').criarCacheCatalogo> }} dependencias */
export function rotasCatalogo({ catalogo }) {
  const router = express.Router();

  router.get('/catalog', async (_req, res) => {
    res.json(await catalogo.obter());
  });

  return router;
}

// Rota do catálogo da Wardrobe SAPI (contracts/wardrobe-sapi.yaml). Sem idUtilizador: o catálogo é
// igual para todos. Quem a usa é a EAPI, em leitura direta (WDB-02), com cache de 1 h do lado dela.
import express from 'express';

/**
 * @param {ReturnType<typeof import('../catalogo.js').criarRepositorioCatalogo>} catalogo
 */
export function rotasCatalogo(catalogo) {
  const router = express.Router();

  // WDB-02: categorias, estações, estilos e etiquetas meteorológicas. 200
  router.get('/catalog', async (_req, res) => {
    res.json(await catalogo.obter());
  });

  return router;
}

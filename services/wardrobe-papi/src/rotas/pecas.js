// Rotas das peças da Wardrobe PAPI (contracts/wardrobe-papi.yaml). Validam o pedido, chamam as regras
// (src/pecas.js) e respondem. O utilizador vem sempre do X-User-Id (req.idUtilizador).
import express from 'express';
import { validarFiltrosPecas, validarIdPeca } from '../validacao.js';

/**
 * @param {ReturnType<typeof import('../pecas.js').criarServicoPecas>} pecas
 */
export function rotasPecas(pecas) {
  const router = express.Router();

  // WDB-01: lista paginada, total em X-Total-Count. 200 | 422
  router.get('/pieces', async (req, res) => {
    const { itens, total } = await pecas.listar(req.idUtilizador, validarFiltrosPecas(req.query));
    res.set('X-Total-Count', String(total));
    res.json({ items: itens });
  });

  // WDB-03: detalhe. Peça de outra pessoa ou eliminada = 404 (NFR-05). 200 | 404 | 422
  router.get('/pieces/:idPeca', async (req, res) => {
    res.json(await pecas.obter(req.idUtilizador, validarIdPeca(req.params)));
  });

  return router;
}

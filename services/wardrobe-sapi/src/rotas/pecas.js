// Rotas das peças da Wardrobe SAPI (contracts/wardrobe-sapi.yaml). Validam o pedido, chamam o
// repositório (src/pecas.js, o único sítio com SQL), trocam o caminho da foto pelos URLs e respondem.
import express from 'express';
import { validarFiltrosPecas } from '../validacao.js';

/**
 * Peça do repositório → PecaResumo do contrato: sai o caminho no bucket, entra a miniaturaUrl.
 * @param {ReturnType<typeof import('../fotos.js').criarFotosProvisorias>} fotos
 */
async function paraResumo({ foto, estadoFoto, ...peca }, fotos) {
  return { ...peca, miniaturaUrl: await fotos.urlMiniatura(foto, estadoFoto) };
}

/**
 * @param {ReturnType<typeof import('../pecas.js').criarRepositorioPecas>} pecas
 * @param {ReturnType<typeof import('../fotos.js').criarFotosProvisorias>} fotos
 */
export function rotasPecas(pecas, fotos) {
  const router = express.Router();

  // WDB-01 (OTF-03/04 com ids, SUG-01/02): lista paginada, total em X-Total-Count. 200 | 422
  router.get('/pieces', async (req, res) => {
    const { itens, total } = await pecas.listar(validarFiltrosPecas(req.query));
    res.set('X-Total-Count', String(total));
    res.json({ items: await Promise.all(itens.map((peca) => paraResumo(peca, fotos))) });
  });

  return router;
}

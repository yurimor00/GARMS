// Rotas das peças da Wardrobe PAPI (contracts/wardrobe-papi.yaml). Validam o pedido, chamam as regras
// (src/pecas.js) e respondem. O utilizador vem sempre do X-User-Id (req.idUtilizador).
import express from 'express';
import {
  validarFavorita,
  validarFiltrosPecas,
  validarIdPeca,
  validarPecaAlterar,
  validarPecaCriar,
} from '../validacao.js';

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

  // ADD-02: grava a peça (passo 3 de 3) e publica wardrobe.piece.changed. 201 | 404 FOTO_INVALIDA | 422
  router.post('/pieces', async (req, res) => {
    res.status(201).json(await pecas.criar(req.idUtilizador, validarPecaCriar(req.body)));
  });

  // WDB-03: detalhe. Peça de outra pessoa ou eliminada = 404 (NFR-05). 200 | 404 | 422
  router.get('/pieces/:idPeca', async (req, res) => {
    res.json(await pecas.obter(req.idUtilizador, validarIdPeca(req.params)));
  });

  // WDB-04: editar (só os campos enviados) e publicar wardrobe.piece.changed. 200 | 404 | 422
  router.patch('/pieces/:idPeca', async (req, res) => {
    const idPeca = validarIdPeca(req.params);
    res.json(await pecas.alterar(req.idUtilizador, idPeca, validarPecaAlterar(req.body)));
  });

  // WDB-06: eliminação lógica e wardrobe.piece.changed. 204 | 404 | 422
  router.delete('/pieces/:idPeca', async (req, res) => {
    await pecas.eliminar(req.idUtilizador, validarIdPeca(req.params));
    res.status(204).end();
  });

  // WDB-05: marcar ou desmarcar como favorita e publicar wardrobe.favourite.changed. 200 | 404 | 422
  router.put('/pieces/:idPeca/favourite', async (req, res) => {
    const idPeca = validarIdPeca(req.params);
    res.json(await pecas.marcarFavorita(req.idUtilizador, idPeca, validarFavorita(req.body)));
  });

  return router;
}

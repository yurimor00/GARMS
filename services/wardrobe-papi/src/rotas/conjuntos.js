// Rotas dos conjuntos da Wardrobe PAPI (contracts/wardrobe-papi.yaml). Validam o pedido, chamam
// as regras (src/conjuntos.js) e respondem. O utilizador vem sempre do X-User-Id (req.idUtilizador).
import express from 'express';
import {
  validarConjuntoAlterar,
  validarConjuntoCriar,
  validarConjuntoFavorito,
  validarFiltrosConjuntos,
  validarIdConjunto,
} from '../validacao.js';

const asyncRoute = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/**
 * @param {ReturnType<typeof import('../conjuntos.js').criarServicoConjuntos>} conjuntos
 */
export function rotasConjuntos(conjuntos) {
  const router = express.Router();

  // OTF-01: lista paginada e filtrada; o total vai em X-Total-Count. 200 | 422 | 503
  router.get(
    '/outfits',
    asyncRoute(async (req, res) => {
      const filtros = validarFiltrosConjuntos(req.query);
      const { itens, total } = await conjuntos.listar(req.idUtilizador, filtros);
      res.set('X-Total-Count', String(total));
      res.json({ items: itens });
    }),
  );

  // OTF-02: detalhe do conjunto. 200 | 404 | 422 | 503
  router.get(
    '/outfits/:idConjunto',
    asyncRoute(async (req, res) => {
      const idConjunto = validarIdConjunto(req.params);
      res.json(await conjuntos.obter(req.idUtilizador, idConjunto));
    }),
  );

  // OTF-03: cria conjunto, valida peças e publica wardrobe.outfit.changed. 201 | 404 | 422 | 503
  router.post(
    '/outfits',
    asyncRoute(async (req, res) => {
      res.status(201).json(await conjuntos.criar(req.idUtilizador, validarConjuntoCriar(req.body)));
    }),
  );

  // OTF-04: edita conjunto e publica wardrobe.outfit.changed. 200 | 404 | 422 | 503
  router.patch(
    '/outfits/:idConjunto',
    asyncRoute(async (req, res) => {
      const idConjunto = validarIdConjunto(req.params);
      const alteracoes = validarConjuntoAlterar(req.body);
      res.json(await conjuntos.alterar(req.idUtilizador, idConjunto, alteracoes));
    }),
  );

  // OTF-05: elimina conjunto e publica wardrobe.outfit.changed. 204 | 404 | 422 | 503
  router.delete(
    '/outfits/:idConjunto',
    asyncRoute(async (req, res) => {
      const idConjunto = validarIdConjunto(req.params);
      await conjuntos.eliminar(req.idUtilizador, idConjunto);
      res.status(204).end();
    }),
  );

  // OTF-06: marca/desmarca favorito e publica wardrobe.favourite.changed. 200 | 404 | 422 | 503
  router.put(
    '/outfits/:idConjunto/favourite',
    asyncRoute(async (req, res) => {
      const idConjunto = validarIdConjunto(req.params);
      const conjuntoFavorito = validarConjuntoFavorito(req.body);
      res.json(await conjuntos.marcarFavorito(req.idUtilizador, idConjunto, conjuntoFavorito));
    }),
  );

  return router;
}
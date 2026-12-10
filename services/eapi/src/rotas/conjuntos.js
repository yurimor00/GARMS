// Rotas dos conjuntos (OTF-01 a OTF-06). Contrato: contracts/openapi.yaml (tag Conjuntos).
//
// A EAPI não tem regras dos conjuntos: encaminha para a Wardrobe PAPI com o utilizador do token
// (req.idUtilizador) e devolve a resposta. A validação dos filtros e dos corpos é da Wardrobe PAPI;
// os 404 e 422 dela chegam à app sem mudanças (ver wardrobePapi.js)

import express from 'express';
import { naoEncontrado } from '@garms/common';

const ID_VALIDO = /^[1-9]\d{0,15}$/;

const asyncRoute = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/** idConjunto do caminho, ou 404 se não for um inteiro positivo (NFR-05). */
function idConjuntoDoCaminho(req) {
  const texto = req.params.idConjunto;
  const idConjunto = Number(texto);
  if (!ID_VALIDO.test(texto) || !Number.isSafeInteger(idConjunto)) throw naoEncontrado();
  return idConjunto;
}

/**
 * @param {{ wardrobePapi: ReturnType<typeof import('../wardrobePapi.js').criarClienteWardrobePapi> }} dependencias
 */
export function rotasConjuntos({ wardrobePapi }) {
  const router = express.Router();

  // OTF-01: lista paginada e filtrada; o total vai em X-Total-Count. 200 | 422 | 503
  router.get(
    '/outfits',
    asyncRoute(async (req, res) => {
      const { itens, total } = await wardrobePapi.listarConjuntos(req.idUtilizador, req.query);
      res.set('X-Total-Count', String(total));
      res.json({ items: itens });
    }),
  );

  // OTF-02: detalhe do conjunto. 200 | 404 | 503
  router.get(
    '/outfits/:idConjunto',
    asyncRoute(async (req, res) => {
      res.json(await wardrobePapi.obterConjunto(req.idUtilizador, idConjuntoDoCaminho(req)));
    }),
  );

  // OTF-03: criar conjunto. 201 { idConjunto } | 404 | 422 | 503
  router.post(
    '/outfits',
    asyncRoute(async (req, res) => {
      const criado = await wardrobePapi.criarConjunto(req.idUtilizador, req.body ?? {});
      res.status(201).location(`/api/v1/outfits/${criado.idConjunto}`).json({ idConjunto: criado.idConjunto });
    }),
  );

  // OTF-04: editar conjunto. 200 | 404 | 422 | 503
  router.patch(
    '/outfits/:idConjunto',
    asyncRoute(async (req, res) => {
      const idConjunto = idConjuntoDoCaminho(req);
      res.json(await wardrobePapi.alterarConjunto(req.idUtilizador, idConjunto, req.body ?? {}));
    }),
  );

  // OTF-05: eliminar conjunto. 204 | 404 | 503
  router.delete(
    '/outfits/:idConjunto',
    asyncRoute(async (req, res) => {
      await wardrobePapi.eliminarConjunto(req.idUtilizador, idConjuntoDoCaminho(req));
      res.status(204).end();
    }),
  );

  // OTF-06: marcar/desmarcar favorito. 200 | 404 | 422 | 503
  router.put(
    '/outfits/:idConjunto/favourite',
    asyncRoute(async (req, res) => {
      const idConjunto = idConjuntoDoCaminho(req);
      res.json(await wardrobePapi.marcarConjuntoFavorito(req.idUtilizador, idConjunto, req.body ?? {}));
    }),
  );

  return router;
}
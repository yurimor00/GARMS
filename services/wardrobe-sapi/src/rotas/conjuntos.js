// Rotas dos conjuntos da Wardrobe SAPI (contracts/wardrobe-sapi.yaml). Validam o pedido, chamam
// o repositório (src/conjuntos.js), trocam o caminho da foto das peças por miniaturaUrl e respondem.
import express from 'express';
import { naoEncontrado } from '@garms/common';
import {
  validarConjuntoAlterar,
  validarConjuntoCriar,
  validarConjuntoDoUtilizador,
  validarFiltrosConjuntos,
} from '../validacao.js';

async function paraPecaNoConjunto({ foto, estadoFoto, ...peca }, fotos) {
  return {
    ...peca,
    miniaturaUrl: await fotos.urlMiniatura(foto, estadoFoto),
  };
}

/** Conjunto do repositório → Conjunto (OTF-01 lista, sem idUtilizador). */
async function paraConjunto({ idUtilizador: _ignorado, pecas, ...conjunto }, fotos) {
  return {
    ...conjunto,
    pecas: await Promise.all(pecas.map((p) => paraPecaNoConjunto(p, fotos))),
  };
}

/** Conjunto do repositório → ConjuntoRegisto (OTF-02/03/04, mantém idUtilizador). */
async function paraConjuntoRegisto({ pecas, ...conjunto }, fotos) {
  return {
    ...conjunto,
    pecas: await Promise.all(pecas.map((p) => paraPecaNoConjunto(p, fotos))),
  };
}

/**
 * @param {ReturnType<typeof import('../conjuntos.js').criarRepositorioConjuntos>} conjuntos
 * @param {ReturnType<typeof import('../fotos.js').criarFotosProvisorias>} fotos
 */
export function rotasConjuntos(conjuntos, fotos) {
  const router = express.Router();

  // OTF-01: lista paginada, total em X-Total-Count. 200 | 422
  router.get('/outfits', async (req, res) => {
    const { itens, total } = await conjuntos.listar(validarFiltrosConjuntos(req.query));
    res.set('X-Total-Count', String(total));
    res.json({ items: await Promise.all(itens.map((c) => paraConjunto(c, fotos))) });
  });

  // OTF-03: grava Conjunto + ConjuntoPeca. 201 | 422
  router.post('/outfits', async (req, res) => {
    const dados = validarConjuntoCriar(req.body);
    const conjunto = await conjuntos.criar(dados);
    res.status(201).json(await paraConjuntoRegisto(conjunto, fotos));
  });

  // OTF-02: detalhe do conjunto. Conjunto de outra pessoa = 404 (NFR-05). 200 | 404 | 422
  router.get('/outfits/:idConjunto', async (req, res) => {
    const { idUtilizador, idConjunto } = validarConjuntoDoUtilizador(req.params, req.query);
    const conjunto = await conjuntos.obter(idUtilizador, idConjunto);
    if (!conjunto) throw naoEncontrado();
    res.json(await paraConjuntoRegisto(conjunto, fotos));
  });

  // OTF-04 editar, OTF-06 conjuntoFavorito. 200 | 404 | 422
  router.patch('/outfits/:idConjunto', async (req, res) => {
    const { idUtilizador, idConjunto } = validarConjuntoDoUtilizador(req.params, req.query);
    const alteracoes = validarConjuntoAlterar(req.body);
    const conjunto = await conjuntos.alterar(idUtilizador, idConjunto, alteracoes);
    if (!conjunto) throw naoEncontrado();
    res.json(await paraConjuntoRegisto(conjunto, fotos));
  });

  // OTF-05: elimina o conjunto. 204 | 404 | 422
  router.delete('/outfits/:idConjunto', async (req, res) => {
    const { idUtilizador, idConjunto } = validarConjuntoDoUtilizador(req.params, req.query);
    const eliminado = await conjuntos.eliminar(idUtilizador, idConjunto);
    if (!eliminado) throw naoEncontrado();
    res.status(204).end();
  });

  return router;
}
// Rotas dos conjuntos da Wardrobe SAPI (contracts/wardrobe-sapi.yaml). Validam o pedido, chamam
// o repositório (src/conjuntos.js), trocam o caminho da foto das peças por miniaturaUrl e respondem.
import express from 'express';
import { naoEncontrado } from '@garms/common';
import { caminhoMiniatura } from '../fotos.js';
import {
  validarConjuntoCriar,
  validarIdConjunto,
  validarIdUtilizador,
  validarConjuntoAlterar
} from '../validacao.js';

async function anexarMiniaturas(pecas, fotos) {
  const miniaturas = pecas.map((p) => (p.foto ? caminhoMiniatura(p.foto) : null));
  const caminhosParaAssinar = miniaturas.filter((c) => c !== null);
  const links = caminhosParaAssinar.length ? await fotos.assinar(caminhosParaAssinar) : new Map();

  return pecas.map(({ foto, estadoFoto: _estado, ...peca }, idx) => {
    const caminhoThumb = miniaturas[idx];
    return {
      ...peca,
      miniaturaUrl: caminhoThumb ? (links.get(caminhoThumb) ?? null) : null,
    };
  });
}

/** Conjunto do repositório → ConjuntoRegisto (OTF-03, mantém idUtilizador). */
async function paraConjuntoRegisto({ pecas, ...conjunto }, fotos) {
  return {
    ...conjunto,
    pecas: await anexarMiniaturas(pecas ?? [], fotos),
  };
}

/**
 * @param {ReturnType<typeof import('../conjuntos.js').criarRepositorioConjuntos>} conjuntos
 * @param {ReturnType<typeof import('../fotos.js').criarFotosSemArmazenamento> | ReturnType<typeof import('../fotos.js').criarFotosSupabase>} fotos
 */
export function rotasConjuntos(conjuntos, fotos) {
  const router = express.Router();
  
  // OTF-03: grava Conjunto + ConjuntoPeca. 201 | 422
  router.post('/outfits', async (req, res) => {
    const dados = validarConjuntoCriar(req.body);
    const conjunto = await conjuntos.criar(dados);
    res.status(201).json(await paraConjuntoRegisto(conjunto, fotos));
  });

  // OTF-04: altera conjunto do utilizador. 200 | 404 | 422
  router.patch('/outfits/:idConjunto', async (req, res) => {
    const idConjunto = validarIdConjunto(req.params);
    const idUtilizador = validarIdUtilizador(req.query);
    const alteracoes = validarConjuntoAlterar(req.body);
    const conjunto = await conjuntos.alterar(idUtilizador, idConjunto, alteracoes);
    if (!conjunto) throw naoEncontrado();
    res.status(200).json(await paraConjuntoRegisto(conjunto, fotos));
  });

  // OTF-05: elimina conjunto do utilizador. 204 | 404 | 422
  router.delete('/outfits/:idConjunto', async (req, res) => {
    const idConjunto = validarIdConjunto(req.params);
    const idUtilizador = validarIdUtilizador(req.query);
    const eliminado = await conjuntos.eliminar(idUtilizador, idConjunto);
    if (!eliminado) throw naoEncontrado();
    res.status(204).end();
  });

  return router;
}
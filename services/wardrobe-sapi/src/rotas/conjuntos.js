import express from 'express';
import { naoEncontrado } from '@garms/common';
import { caminhoMiniatura } from '../fotos.js';
import {
  validarConjuntoAlterar,
  validarConjuntoCriar,
  validarFiltrosConjuntos,
  validarIdConjunto,
  validarIdUtilizador,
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

async function paraConjuntoRegisto({ pecas, ...conjunto }, fotos) {
  return {
    ...conjunto,
    pecas: await anexarMiniaturas(pecas ?? [], fotos),
  };
}

export function rotasConjuntos(conjuntos, fotos) {
  const router = express.Router();

  // OTF-01: lista paginada dos conjuntos do utilizador. 200 | 422
  router.get('/outfits', async (req, res) => {
    const filtros = validarFiltrosConjuntos(req.query);
    const { itens, total } = await conjuntos.listar(filtros);
    const items = await Promise.all(itens.map((item) => paraConjuntoRegisto(item, fotos)));
    res.set('X-Total-Count', String(total));
    res.status(200).json({ items });
  });

  // OTF-02: detalhe de um conjunto do utilizador. 200 | 404 | 422
  router.get('/outfits/:idConjunto', async (req, res) => {
    const idConjunto = validarIdConjunto(req.params);
    const idUtilizador = validarIdUtilizador(req.query);
    const conjunto = await conjuntos.obter(idUtilizador, idConjunto);
    if (!conjunto) throw naoEncontrado();
    res.status(200).json(await paraConjuntoRegisto(conjunto, fotos));
  });

  // OTF-03: grava Conjunto + ConjuntoPeca. 201 | 422
  router.post('/outfits', async (req, res) => {
    const dados = validarConjuntoCriar(req.body);
    const conjunto = await conjuntos.criar(dados);
    res.status(201).json(await paraConjuntoRegisto(conjunto, fotos));
  });

  // OTF-04 / OTF-06: altera conjunto do utilizador. 200 | 404 | 422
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
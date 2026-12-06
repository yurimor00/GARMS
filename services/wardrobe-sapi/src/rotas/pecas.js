// Rotas das peças da Wardrobe SAPI (contracts/wardrobe-sapi.yaml). Validam o pedido, chamam o
// repositório (src/pecas.js, o único sítio com SQL), trocam o caminho da foto pelos URLs e respondem.
import express from 'express';
import { ErroApi, naoEncontrado } from '@garms/common';
import { caminhoMiniatura } from '../fotos.js';
import { validarFiltrosPecas, validarPecaAlterar, validarPecaCriar, validarPecaDoUtilizador } from '../validacao.js';

const fotoInvalida = () => new ErroApi(404, 'FOTO_INVALIDA', 'Foto inexistente ou de outro utilizador');

/** Caminho da miniatura de uma peça, ou null se ainda não houver (peças antigas com estadoFoto ≠ processada). */
const miniaturaDe = ({ foto, estadoFoto }) => (estadoFoto === 'processada' ? caminhoMiniatura(foto) : null);

/**
 * Peças do repositório → PecaResumo do contrato: sai o caminho no bucket, entra a miniaturaUrl.
 * Os links da página inteira são assinados num só pedido ao Supabase (NFR-03: catálogo em ≤ 2 s).
 * @param {object[]} lista
 * @param {ReturnType<typeof import('../fotos.js').criarFotosSupabase>} fotos
 */
async function paraResumos(lista, fotos) {
  const links = await fotos.assinar(lista.map(miniaturaDe).filter(Boolean));
  return lista.map(({ foto, estadoFoto, ...peca }) => {
    const miniatura = miniaturaDe({ foto, estadoFoto });
    return { ...peca, miniaturaUrl: (miniatura && links.get(miniatura)) || null };
  });
}

/**
 * Peça do repositório → PecaRegisto do contrato: mantém o caminho (foto) e acrescenta os dois URLs.
 * @param {ReturnType<typeof import('../fotos.js').criarFotosSupabase>} fotos
 */
async function paraRegisto(peca, fotos) {
  const miniatura = miniaturaDe(peca);
  const links = await fotos.assinar([peca.foto, miniatura].filter(Boolean));
  return { ...peca, fotoUrl: links.get(peca.foto) ?? null, miniaturaUrl: (miniatura && links.get(miniatura)) || null };
}

/**
 * @param {ReturnType<typeof import('../pecas.js').criarRepositorioPecas>} pecas
 * @param {ReturnType<typeof import('../fotos.js').criarFotosSupabase>} fotos
 */
export function rotasPecas(pecas, fotos) {
  const router = express.Router();

  // WDB-01 (OTF-03/04 com ids, SUG-01/02): lista paginada, total em X-Total-Count. 200 | 422
  router.get('/pieces', async (req, res) => {
    const { itens, total } = await pecas.listar(validarFiltrosPecas(req.query));
    res.set('X-Total-Count', String(total));
    res.json({ items: await paraResumos(itens, fotos) });
  });

  // ADD-02: grava a peça (passo 3 de 3). A foto tem de ser do próprio utilizador. 201 | 404 | 422
  router.post('/pieces', async (req, res) => {
    const dados = validarPecaCriar(req.body);
    if (!(await fotos.fotoDoUtilizador(dados.foto, dados.idUtilizador))) throw fotoInvalida();
    const peca = await pecas.criar(dados);
    res.status(201).json(await paraRegisto(peca, fotos));
  });

  // WDB-03: detalhe da peça (também eliminadas). Peça de outra pessoa = 404 (NFR-05). 200 | 404 | 422
  router.get('/pieces/:idPeca', async (req, res) => {
    const { idUtilizador, idPeca } = validarPecaDoUtilizador(req.params, req.query);
    const peca = await pecas.obter(idUtilizador, idPeca);
    if (!peca) throw naoEncontrado();
    res.json(await paraRegisto(peca, fotos));
  });

  // WDB-04 editar, WDB-05 favorita, WDB-06 eliminar (eliminadaData). Só os campos enviados.
  // 200 | 404 (peça de outra pessoa, NFR-05; ou FOTO_INVALIDA) | 422
  router.patch('/pieces/:idPeca', async (req, res) => {
    const { idUtilizador, idPeca } = validarPecaDoUtilizador(req.params, req.query);
    const alteracoes = validarPecaAlterar(req.body);
    if (alteracoes.foto !== undefined && !(await fotos.fotoDoUtilizador(alteracoes.foto, idUtilizador))) {
      throw fotoInvalida();
    }
    const peca = await pecas.alterar(idUtilizador, idPeca, alteracoes);
    if (!peca) throw naoEncontrado();
    res.json(await paraRegisto(peca, fotos));
  });

  return router;
}

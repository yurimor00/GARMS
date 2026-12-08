// Rota da exportação da Wardrobe SAPI (contracts/wardrobe-sapi.yaml, GET /export), PER-07 / SCRUM-98.
// Lê tudo do utilizador (src/exportacao.js) e troca os caminhos das fotos pelos URLs assinados, todos
// num só pedido ao Supabase.
import express from 'express';
import { caminhoMiniatura } from '../fotos.js';
import { validarIdUtilizador } from '../validacao.js';

/** Caminho da miniatura, ou null se ainda não houver (estadoFoto ≠ processada). */
const miniaturaDe = ({ foto, estadoFoto }) => (estadoFoto === 'processada' ? caminhoMiniatura(foto) : null);

/** PecaNoConjunto do contrato: sai o caminho, entra a miniaturaUrl. */
function pecaNoConjunto({ foto, estadoFoto, ...peca }, links) {
  const miniatura = miniaturaDe({ foto, estadoFoto });
  return { ...peca, miniaturaUrl: (miniatura && links.get(miniatura)) || null };
}

/**
 * @param {ReturnType<typeof import('../exportacao.js').criarRepositorioExportacao>} exportacao
 * @param {ReturnType<typeof import('../fotos.js').criarFotosSupabase>} fotos
 */
export function rotasExportacao(exportacao, fotos) {
  const router = express.Router();

  // PER-07 (pela Wardrobe PAPI): ExportacaoGuardaRoupa. 200 | 422
  router.get('/export', async (req, res) => {
    const dados = await exportacao.obter(validarIdUtilizador(req.query));

    const aninhadas = [...dados.conjuntos, ...dados.historico].flatMap((item) => item.pecas);
    const caminhos = [
      ...dados.pecas.flatMap((peca) => [peca.foto, miniaturaDe(peca)]),
      ...aninhadas.map(miniaturaDe),
    ].filter(Boolean);
    const links = await fotos.assinar(caminhos);

    res.json({
      pecas: dados.pecas.map(({ foto, ...peca }) => {
        const miniatura = miniaturaDe({ foto, estadoFoto: peca.estadoFoto });
        return {
          ...peca,
          fotoUrl: links.get(foto) ?? null,
          miniaturaUrl: (miniatura && links.get(miniatura)) || null,
        };
      }),
      conjuntos: dados.conjuntos.map((cj) => ({ ...cj, pecas: cj.pecas.map((p) => pecaNoConjunto(p, links)) })),
      historico: dados.historico.map((r) => ({ ...r, pecas: r.pecas.map((p) => pecaNoConjunto(p, links)) })),
      eventos: dados.eventos,
    });
  });

  return router;
}
// Rota das fotos da Wardrobe PAPI (contracts/wardrobe-papi.yaml). O utilizador vem do X-User-Id.
import express from 'express';
import { receberImagem } from '@garms/common';

/** @param {ReturnType<typeof import('../wardrobeSapi.js').criarClienteWardrobeSapi>} wardrobeSapi */
export function rotasFotos(wardrobeSapi) {
  const router = express.Router();

  // ADD-01 (passo 1 de 3 de adicionar peça): valida a imagem (formato pelos primeiros bytes, até 5 MB) e
  // passa-a à Wardrobe SAPI, a única que fala com o bucket (regra 6). Não publica eventos: a peça só
  // existe no POST /pieces. 201 Foto | 413 FICHEIRO_GRANDE | 415 FORMATO_INVALIDO | 503
  router.post('/photos', receberImagem(), async (req, res) => {
    const foto = await wardrobeSapi.enviarFoto(req.idUtilizador, req.imagem);
    res.status(201).json(foto);
  });

  return router;
}

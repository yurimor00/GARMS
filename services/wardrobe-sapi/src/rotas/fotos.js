// Rotas das fotos da Wardrobe SAPI (contracts/wardrobe-sapi.yaml): a única porta para o bucket (regra 6).
import express from 'express';
import { receberImagem, validacao } from '@garms/common';
import { validarIdUtilizador } from '../validacao.js';

const TIPOS = ['peca', 'avatar'];

/** Parâmetro tipo (peca por omissão). */
function validarTipo(tipo) {
  if (tipo === undefined) return 'peca';
  if (!TIPOS.includes(tipo)) throw validacao([{ campo: 'tipo', erro: `um de: ${TIPOS.join(', ')}` }]);
  return tipo;
}

/** @param {ReturnType<typeof import('../fotos.js').criarFotosSupabase>} fotos */
export function rotasFotos(fotos) {
  const router = express.Router();

  // ADD-01 (tipo=peca, chamado pela Wardrobe PAPI) e PER-02 (tipo=avatar, Account PAPI).
  // Valida os parâmetros antes de ler o ficheiro: não vale a pena receber 5 MB para um pedido inválido.
  // 201 { foto, url } | 413 FICHEIRO_GRANDE | 415 FORMATO_INVALIDO | 422
  router.post(
    '/photos',
    (req, res, next) => {
      req.dadosFoto = { idUtilizador: validarIdUtilizador(req.query), tipo: validarTipo(req.query.tipo) };
      next();
    },
    receberImagem(),
    async (req, res) => {
      const { idUtilizador, tipo } = req.dadosFoto;
      const foto = await fotos.guardar(idUtilizador, tipo, req.imagem);
      req.log?.info({ idUtilizador, tipo, formato: req.imagem.formato, bytes: req.imagem.bytes.length }, 'foto guardada');
      res.status(201).json(foto);
    },
  );

  // PER-08: apaga todas as fotos do utilizador (chamado quando a conta é eliminada, por user.deleted). 204
  router.delete('/photos', async (req, res) => {
    const idUtilizador = validarIdUtilizador(req.query);
    const apagadas = await fotos.apagarDoUtilizador(idUtilizador);
    req.log?.info({ idUtilizador, apagadas }, 'fotos do utilizador apagadas');
    res.status(204).end();
  });

  return router;
}

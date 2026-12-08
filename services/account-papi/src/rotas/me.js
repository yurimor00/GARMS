// Rotas /me da Account PAPI (contracts/account-papi.yaml). Todas em nome do utilizador do X-User-Id
// (req.idUtilizador, posto por exigirIdUtilizador): a EAPI tira-o do token (regra 3), por isso não há
// forma de ler os dados de outra pessoa.
import express from 'express';
import { naoEncontrado } from '@garms/common';
import { exigirIdUtilizador } from '../validacao.js';

/**
 * @param {ReturnType<typeof import('../userSapi.js').criarClienteUserSapi>} userSapi
 */
export function rotasMe(userSapi) {
  const router = express.Router();

  // Só nas rotas /me: as outras rotas (ex.: POST /accounts) não levam X-User-Id
  router.use('/me', exigirIdUtilizador());

  // PER-04, PER-07 (exportação): PreferenciasUtilizador. 200 | 404 | 422 | 503
  router.get('/me/preferences', async (req, res) => {
    const preferencias = await userSapi.obterPreferencias(req.idUtilizador);
    if (!preferencias) throw naoEncontrado();
    res.json(preferencias);
  });

  return router;
}
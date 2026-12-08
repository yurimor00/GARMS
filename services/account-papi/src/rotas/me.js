// Rotas /me da Account PAPI (contracts/account-papi.yaml), SCRUM-124. O utilizador vem sempre do
// X-User-Id (req.idUtilizador, regra 3), nunca do corpo. Validam, chamam as regras e respondem.
import express from 'express';
import {
  exigirIdUtilizador,
  validarContaAlterar,
  validarLocalizacao,
  validarNotificacoes,
  validarPreferenciasEstilo,
} from '../validacao.js';

/**
 * @param {{
 *   contas: ReturnType<typeof import('../contas.js').criarServicoContas>,
 *   preferencias: ReturnType<typeof import('../preferencias.js').criarServicoPreferencias>,
 * }} servicos
 */
export function rotasMe({ contas, preferencias }) {
  const router = express.Router();
  // Só nas rotas /me: as /accounts são chamadas pela EAPI antes de haver idUtilizador (ACC-01)
  router.use('/me', exigirIdUtilizador());

  // PER-01: muda o nome. 200 | 404 | 422 | 503
  router.patch('/me', async (req, res) => {
    const { nome } = validarContaAlterar(req.body);
    res.json(await contas.alterarNome(req.idUtilizador, nome));
  });

  // PER-08: elimina a conta (Auth0 + User SAPI, com CASCADE) e publica user.deleted. 204 | 404 | 422 | 502 | 503
  router.delete('/me', async (req, res) => {
    await contas.eliminarConta(req.idUtilizador);
    req.log?.info({ idUtilizador: req.idUtilizador }, 'PER-08: conta eliminada');
    res.status(204).end();
  });

  // PER-04, SUG-01. 200 | 404 | 422 | 503
  router.get('/me/preferences', async (req, res) => {
    res.json(await preferencias.obter(req.idUtilizador));
  });

  // PER-05: estilos (máx. 3) e as três opções; publica user.preferences.updated. 200 | 404 | 422 | 503
  router.put('/me/preferences', async (req, res) => {
    res.json(await preferencias.guardarEstilos(req.idUtilizador, validarPreferenciasEstilo(req.body)));
  });

  // PER-06: liga ou desliga os avisos meteorológicos. 200 | 404 | 422 | 503
  router.put('/me/notifications', async (req, res) => {
    const { notificacoesAtivas } = validarNotificacoes(req.body);
    res.json(await preferencias.alterarNotificacoes(req.idUtilizador, notificacoesAtivas));
  });

  // SUG-05: GPS ou cidade escolhida; publica user.location.updated. 200 | 404 | 422 | 503
  router.put('/me/location', async (req, res) => {
    res.json(await preferencias.guardarLocalizacao(req.idUtilizador, validarLocalizacao(req.body)));
  });

  return router;
}
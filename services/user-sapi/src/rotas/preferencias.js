// Rotas de preferências da User SAPI (contracts/user-sapi.yaml 2.0.2), SCRUM-124. Validam o pedido,
// chamam o repositório (src/preferencias.js) e respondem. Sem regras de negócio: o limite de estilos
// é verificado aqui só como guarda da BD; quem decide e publica eventos é a Account PAPI.
import express from 'express';
import { naoEncontrado } from '@garms/common';
import { validarIdUtilizador, validarPreferenciasAlterar, validarPreferenciasEstilo } from '../validacao.js';

/**
 * @param {ReturnType<typeof import('../preferencias.js').criarRepositorioPreferencias>} preferencias
 */
export function rotasPreferencias(preferencias) {
  const router = express.Router();

  // PER-04, SUG-01. 200 | 404 | 422
  router.get('/users/:idUtilizador/preferences', async (req, res) => {
    const prefs = await preferencias.obter(validarIdUtilizador(req.params.idUtilizador));
    if (!prefs) throw naoEncontrado();
    res.json(prefs);
  });

  // PER-05: substitui os estilos e as três opções. 200 | 404 | 422
  router.put('/users/:idUtilizador/preferences', async (req, res) => {
    const id = validarIdUtilizador(req.params.idUtilizador);
    const guardadas = await preferencias.substituirEstilos(id, validarPreferenciasEstilo(req.body));
    if (!guardadas) throw naoEncontrado();
    res.json(guardadas);
  });

  // PER-06 (notificações), SUG-05 (localização). 200 | 404 | 422
  router.patch('/users/:idUtilizador/preferences', async (req, res) => {
    const id = validarIdUtilizador(req.params.idUtilizador);
    const prefs = await preferencias.alterar(id, validarPreferenciasAlterar(req.body));
    if (!prefs) throw naoEncontrado();
    res.json(prefs);
  });

  return router;
}

// Rotas de utilizadores da User SAPI (contracts/user-sapi.yaml 2.0.1). Validam o pedido, chamam o
// repositório (src/utilizadores.js, o único sítio com SQL) e respondem. Sem regras de negócio:
// quem decide o que é um «primeiro login» é a Account PAPI.
import express from 'express';
import { naoEncontrado } from '@garms/common';
import { validarAuthSub, validarIdUtilizador, validarUtilizadorAlterar, validarUtilizadorCriar } from '../validacao.js';

/**
 * @param {ReturnType<typeof import('../utilizadores.js').criarRepositorioUtilizadores>} utilizadores
 */
export function rotasUtilizadores(utilizadores) {
  const router = express.Router();

  // ACC-01: a conta do Auth0 já tem Utilizador? 200 | 404 | 422
  router.get('/users', async (req, res) => {
    const utilizador = await utilizadores.procurarPorAuthSub(validarAuthSub(req.query));
    if (!utilizador) throw naoEncontrado();
    res.json(utilizador);
  });

  // ACC-01: cria o Utilizador e a PreferenciaUtilizador. 201 | 409 | 422
  router.post('/users', async (req, res) => {
    const criado = await utilizadores.criar(validarUtilizadorCriar(req.body));
    res.status(201).json(criado);
  });

  // ACC-04, PER-07, PER-08. 200 | 404 | 422
  router.get('/users/:idUtilizador', async (req, res) => {
    const utilizador = await utilizadores.obterPorId(validarIdUtilizador(req.params.idUtilizador));
    if (!utilizador) throw naoEncontrado();
    res.json(utilizador);
  });

  // PER-01 (nome), PER-02 (fotoPerfil). 200 | 404 | 422
  router.patch('/users/:idUtilizador', async (req, res) => {
    const id = validarIdUtilizador(req.params.idUtilizador);
    const utilizador = await utilizadores.alterar(id, validarUtilizadorAlterar(req.body));
    if (!utilizador) throw naoEncontrado();
    res.json(utilizador);
  });

  // PER-08: apaga o utilizador e, por CASCADE, todos os seus dados em dw_principal. 204 | 404 | 422
  router.delete('/users/:idUtilizador', async (req, res) => {
    const id = validarIdUtilizador(req.params.idUtilizador);
    if (!(await utilizadores.eliminar(id))) throw naoEncontrado();
    req.log?.info({ idUtilizador: id }, 'PER-08: utilizador eliminado');
    res.status(204).end();
  });

  return router;
}
// Rotas da conta (contracts/account-papi.yaml). Validam o pedido, chamam as regras (src/contas.js)
// e escolhem o código de estado. Não falam com a User SAPI diretamente.
import express from 'express';
import { validarContaResolver, validarIdUtilizador } from '../validacao.js';

/**
 * @param {ReturnType<typeof import('../contas.js').criarServicoContas>} contas
 */
export function rotasContas(contas) {
  const router = express.Router();

  // ACC-01: obter ou criar a conta do Auth0. 200 (já existia) | 201 (criada) | 409 | 422 | 503
  router.post('/accounts', async (req, res) => {
    const { criada, conta } = await contas.resolverConta(validarContaResolver(req.body));
    // O idUtilizador não é um dado pessoal direto (o nome e o email não vão para os logs)
    if (criada) req.log?.info({ idUtilizador: conta.idUtilizador }, 'ACC-01: conta criada');
    res.status(criada ? 201 : 200).json(conta);
  });

  // ACC-04, PER-07: dados da conta. 200 | 404 | 422 | 503
  router.get('/accounts/:idUtilizador', async (req, res) => {
    res.json(await contas.obterConta(validarIdUtilizador(req.params.idUtilizador)));
  });

  return router;
}

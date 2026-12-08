// GET /api/v1/me (ACC-01, ACC-04): o primeiro pedido da app depois do login. Contrato: contracts/openapi.yaml, getMe.
//
// Quando a rota corre, a autenticação já validou o token e resolveu o idUtilizador (criando a conta no
// primeiro login, ACC-01). Aqui só se AGREGA, em paralelo:
//   - Account PAPI GET /accounts/{id}  → a conta (obrigatória: sem ela não há /me)
//   - Wardrobe PAPI GET /summary       → os contadores (opcionais: regra 7, uma falha não derruba o resto)
//
// GET /api/v1/me/export (PER-07, RGPD): o ficheiro JSON com tudo o que é da pessoa. Agrega, em paralelo:
//   - Account PAPI GET /accounts/{id} e GET /me/preferences → conta e preferências
//   - Wardrobe PAPI GET /export                             → peças, conjuntos, histórico e eventos
// Aqui não há dados opcionais: se alguma parte falhar é 503 (uma exportação incompleta enganaria a pessoa).
import express from 'express';
import { naoAutenticado } from '@garms/common';

/**
 * @param {{
 *   accountPapi: ReturnType<typeof import('../accountPapi.js').criarClienteAccountPapi>,
 *   wardrobePapi: ReturnType<typeof import('../wardrobePapi.js').criarClienteWardrobePapi>,
 *   cache: { apagar: (sub: string) => Promise<void> },
 * }} dependencias
 */
export function rotasMe({ accountPapi, wardrobePapi, cache }) {
  const router = express.Router();

  router.get('/me', async (req, res) => {
    const { idUtilizador } = req;

    // As duas chamadas ao mesmo tempo: o /me demora o que demorar a mais lenta, não a soma
    const [conta, contadores] = await Promise.all([
      accountPapi.obterConta(idUtilizador),
      contadoresOuNull(wardrobePapi, idUtilizador, req.log),
    ]);

    if (!conta) {
      // O Redis ainda tinha sub → idUtilizador, mas a conta já não existe (ex.: foi eliminada com um
      // token ainda em uso). A sessão aponta para uma conta que não existe: esquece-se a correspondência
      // e a app volta ao login. Não se recria a conta (o utilizador acabou de a apagar).
      await cache.apagar(req.auth.payload.sub);
      req.log?.warn('GET /me: a conta já não existe; cache limpa');
      throw naoAutenticado('A sua conta já não existe. Inicie sessão outra vez.');
    }

    res.json({ ...conta, contadores });
  });

  // PER-07: 200 Exportacao (como ficheiro a descarregar) | 401 | 503
  router.get('/me/export', async (req, res) => {
    const { idUtilizador } = req;
    const [conta, preferencias, guardaRoupa] = await Promise.all([
      accountPapi.obterConta(idUtilizador),
      accountPapi.obterPreferencias(idUtilizador),
      wardrobePapi.exportar(idUtilizador),
    ]);

    if (!conta || !preferencias) {
      // Como no GET /me: a conta já não existe (eliminada com um token ainda em uso)
      await cache.apagar(req.auth.payload.sub);
      req.log?.warn('GET /me/export: a conta já não existe; cache limpa');
      throw naoAutenticado('A sua conta já não existe. Inicie sessão outra vez.');
    }

    res.set('Content-Disposition', `attachment; filename="digital-wardrobe-${idUtilizador}.json"`);
    res.set('Cache-Control', 'no-store'); // dados pessoais: nada de caches pelo caminho
    res.json({
      conta,
      preferencias,
      pecas: guardaRoupa.pecas,
      conjuntos: guardaRoupa.conjuntos,
      historico: guardaRoupa.historico,
      eventos: guardaRoupa.eventos,
    });
  });

  return router;
}

/**
 * Contadores, ou null se a Wardrobe PAPI não responder (503). Fica um aviso no log com a causa.
 * Outros erros (bugs, ex.: idUtilizador inválido) não se escondem: seguem para o 500.
 */
async function contadoresOuNull(wardrobePapi, idUtilizador, log) {
  try {
    return await wardrobePapi.obterContadores(idUtilizador);
  } catch (erro) {
    if (erro.estado !== 503) throw erro;
    log?.warn({ causa: erro.causa }, 'GET /me sem contadores: Wardrobe PAPI indisponível');
    return null;
  }
}
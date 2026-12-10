// Rotas /me da EAPI (contracts/openapi.yaml):
// - GET /me (ACC-01, ACC-04): o primeiro pedido da app depois do login;
// - SCRUM-124: PATCH /me (PER-01), GET/PUT /me/preferences (PER-04, PER-05), PUT /me/notifications (PER-06);
// - SCRUM-126: PUT /me/location (SUG-05).
//
// Quando a rota corre, a autenticação já validou o token e resolveu o idUtilizador (criando a conta no
// primeiro login, ACC-01). As escritas seguem para a Account PAPI (regra 2); as leituras de página AGREGAM,
// em paralelo, uma parte obrigatória (Account PAPI) e uma opcional (Wardrobe PAPI: regra 7, uma falha
// não derruba o resto):
//   - GET /me              = Account PAPI GET /accounts/{id}  + Wardrobe PAPI GET /summary
//   - GET /me/preferences  = Account PAPI GET /me/preferences + Wardrobe PAPI GET /favourites/summary
// GET /me/export (PER-07, RGPD) junta tudo, sem partes opcionais: se alguma falhar é 503 (uma exportação
// incompleta enganaria a pessoa):
//   - GET /me/export       = Account PAPI GET /accounts/{id} + GET /me/preferences + Wardrobe PAPI GET /export
// DELETE /me (PER-08, SCRUM-99) exige um login recente (claim https://garms/auth_time com menos de 5 minutos)
// e segue para a Account PAPI, que apaga no Auth0 e na User SAPI e publica user.deleted.
import express from 'express';
import { ErroApi, naoAutenticado } from '@garms/common';
import { CLAIMS } from '../auth.js';
import { lerMultipart } from './pecas.js';

/** PER-08: o login tem de ter sido feito há menos de 5 minutos (contracts/openapi.yaml). */
export const LOGIN_RECENTE_SEGUNDOS = 5 * 60;
// Diferença de relógio aceite entre o Auth0 e o servidor (um auth_time «no futuro» por poucos segundos)
const TOLERANCIA_RELOGIO_SEGUNDOS = 60;
const MENSAGEM_REAUTENTICACAO = 'Volte a iniciar sessão para confirmar a eliminação da conta.';

/** true se a claim auth_time do token disser que o login foi feito há menos de LOGIN_RECENTE_SEGUNDOS. */
export function loginRecente(payload, agora = Date.now()) {
  const authTime = payload?.[CLAIMS.authTime];
  if (!Number.isFinite(authTime)) return false;
  const idade = Math.floor(agora / 1000) - authTime;
  return idade <= LOGIN_RECENTE_SEGUNDOS && idade >= -TOLERANCIA_RELOGIO_SEGUNDOS;
}

/**
 * @param {{
 *   accountPapi: ReturnType<typeof import('../accountPapi.js').criarClienteAccountPapi>,
 *   wardrobePapi: ReturnType<typeof import('../wardrobePapi.js').criarClienteWardrobePapi>,
 *   cache: { apagar: (sub: string) => Promise<void> },
 * }} dependencias
 */
export function rotasMe({ accountPapi, wardrobePapi, cache }) {
  const router = express.Router();

  /**
   * A Account PAPI disse 404: o Redis ainda tinha sub → idUtilizador, mas a conta já não existe (ex.: foi
   * eliminada com um token ainda em uso). Esquece-se a correspondência e a app volta ao login. Não se
   * recria a conta (o utilizador acabou de a apagar).
   */
  async function contaJaNaoExiste(req) {
    await cache.apagar(req.auth.payload.sub);
    req.log?.warn(`${req.method} ${req.path}: a conta já não existe; cache limpa`);
    return naoAutenticado('A sua conta já não existe. Inicie sessão outra vez.');
  }

  /** Exige que a conta exista: devolve o resultado da Account PAPI, ou lança 401 (com a cache limpa) se for null. */
  async function exigirConta(req, resultado) {
    if (resultado === null) throw await contaJaNaoExiste(req);
    return resultado;
  }

  router.get('/me', async (req, res) => {
    const { idUtilizador } = req;
    // As duas chamadas ao mesmo tempo: o /me demora o que demorar a mais lenta, não a soma
    const [conta, contadores] = await Promise.all([
      accountPapi.obterConta(idUtilizador),
      opcionalOuNull(() => wardrobePapi.obterContadores(idUtilizador), req.log, 'GET /me sem contadores: Wardrobe PAPI indisponível'),
    ]);
    res.json({ ...(await exigirConta(req, conta)), contadores });
  });

  // PER-01: muda o nome. A validação é da Account PAPI; o 422 dela chega à app tal como veio.
  router.patch('/me', async (req, res) => {
    res.json(await exigirConta(req, await accountPapi.alterarConta(req.idUtilizador, req.body ?? {})));
  });

  // PER-04: PreferenciasVista. Só os campos do contrato público: as coordenadas exatas (latitude e
  // longitude) ficam entre serviços e nunca saem para a app (NFR-05).
  router.get('/me/preferences', async (req, res) => {
    const { idUtilizador } = req;
    const [preferencias, favoritos] = await Promise.all([
      accountPapi.obterPreferencias(idUtilizador),
      opcionalOuNull(
        () => wardrobePapi.obterResumoFavoritos(idUtilizador),
        req.log,
        'GET /me/preferences sem favoritos: Wardrobe PAPI indisponível',
      ),
    ]);
    const guardadas = await exigirConta(req, preferencias);
    res.json({
      estilos: guardadas.estilos,
      priorizarFavorito: guardadas.priorizarFavorito,
      evitarRepeticao: guardadas.evitarRepeticao,
      aprenderComUso: guardadas.aprenderComUso,
      localizacaoAtiva: guardadas.localizacaoAtiva,
      cidade: guardadas.cidade,
      notificacoesAtivas: guardadas.notificacoesAtivas,
      lembretesEventosAtivos: guardadas.lembretesEventosAtivos,
      favoritos,
    });
  });

  // PER-05: estilos (máx. 3, regra da Account PAPI) e as três opções.
  router.put('/me/preferences', async (req, res) => {
    res.json(await exigirConta(req, await accountPapi.guardarPreferencias(req.idUtilizador, req.body ?? {})));
  });

  // PER-06: liga ou desliga os avisos meteorológicos (weather:alert só vai a quem os tem ligados).
  router.put('/me/notifications', async (req, res) => {
    res.json(await exigirConta(req, await accountPapi.alterarNotificacoes(req.idUtilizador, req.body ?? {})));
  });

  // SUG-05: GPS ou cidade escolhida (a validação é da Account PAPI, que publica user.location.updated).
  // Responde a LocalizacaoGuardada: as coordenadas ficam entre serviços (NFR-05).
  router.put('/me/location', async (req, res) => {
    const guardada = await exigirConta(req, await accountPapi.guardarLocalizacao(req.idUtilizador, req.body ?? {}));
    res.json({ localizacaoAtiva: guardada.localizacaoAtiva, cidade: guardada.cidade });
  });

  // PER-02 (SCRUM-116): muda a foto de perfil. O multipart vai tal como veio para a Account PAPI.
  // 200 FotoPerfil | 401 | 413 | 415 | 503
  router.put('/me/avatar', lerMultipart, async (req, res) => {
    const multipart = { dados: req.body, tipo: req.headers['content-type'] };
    res.json(await exigirConta(req, await accountPapi.mudarFoto(req.idUtilizador, multipart)));
  });

  // PER-07: o ficheiro JSON com tudo o que é da pessoa. 200 Exportacao | 401 | 503
  router.get('/me/export', async (req, res) => {
    const { idUtilizador } = req;
    const [conta, preferencias, guardaRoupa] = await Promise.all([
      accountPapi.obterConta(idUtilizador),
      accountPapi.obterPreferencias(idUtilizador),
      wardrobePapi.exportar(idUtilizador),
    ]);
    if (conta === null || preferencias === null) throw await contaJaNaoExiste(req);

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

  // PER-08: elimina a conta e todos os dados. 204 | 401 (REAUTENTICACAO_NECESSARIA) | 502 | 503
  router.delete('/me', async (req, res) => {
    if (!loginRecente(req.auth?.payload)) {
      throw new ErroApi(401, 'REAUTENTICACAO_NECESSARIA', MENSAGEM_REAUTENTICACAO);
    }
    // null = a conta já não existia (ex.: pedido repetido): o resultado é o mesmo, a conta não existe
    await accountPapi.eliminarConta(req.idUtilizador);
    // Esquece o sub → idUtilizador: um token antigo que ainda ande por aí já não chega a esta conta
    await cache.apagar(req.auth.payload.sub);
    req.log?.info('PER-08: conta eliminada');
    res.status(204).end();
  });

  return router;
}

/**
 * Parte opcional de uma página: o valor, ou null se o serviço não responder (503). Fica um aviso no log
 * com a causa. Outros erros (bugs, ex.: idUtilizador inválido) não se escondem: seguem para o 500.
 */
async function opcionalOuNull(pedir, log, mensagem) {
  try {
    return await pedir();
  } catch (erro) {
    if (erro.estado !== 503) throw erro;
    log?.warn({ causa: erro.causa }, mensagem);
    return null;
  }
}

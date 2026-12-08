// Onde pedir a previsão: a mesma regra para o GET /weather (SUG-03) e o GET /today (SUG-01), para as duas
// rotas não divergirem. Decisões «Localização guardada no Try again e cidade com coordenadas» e «Today sem
// Recommendation Service»: primeiro os parâmetros do pedido; sem eles, a localização guardada (Account PAPI),
// porque a app não conhece as coordenadas (o GET /me/preferences não as devolve, NFR-05).
import { ErroApi, naoAutenticado } from '@garms/common';

/**
 * Valor de texto da query, ou undefined se não vier, vier vazio (?latitude=) ou repetido (?a=1&a=2, que o
 * Express dá como lista): um parâmetro vazio não pode impedir o uso da localização guardada.
 */
export const valorDaQuery = (valor) => (typeof valor === 'string' && valor.trim() !== '' ? valor : undefined);

/**
 * @param {{
 *   accountPapi: ReturnType<typeof import('./accountPapi.js').criarClienteAccountPapi>,
 *   cache: { apagar: (sub: string) => Promise<void> },
 * }} dependencias
 * @returns {(req: import('express').Request) => Promise<{ latitude?: unknown, longitude?: unknown, cidade?: unknown }>}
 */
export function criarResolverLocalizacao({ accountPapi, cache }) {
  /** Sem parâmetros: as coordenadas guardadas, ou a cidade, ou 422 SEM_LOCALIZACAO. */
  async function localGuardado(req) {
    const prefs = await accountPapi.obterPreferencias(req.idUtilizador);
    if (prefs === null) {
      // Como nas rotas /me: a conta já não existe; esquece-se o sub e a app volta ao login
      await cache.apagar(req.auth.payload.sub);
      req.log?.warn(`${req.method} ${req.path}: a conta já não existe; cache limpa`);
      throw naoAutenticado('A sua conta já não existe. Inicie sessão outra vez.');
    }
    if (prefs.latitude != null && prefs.longitude != null) return { latitude: prefs.latitude, longitude: prefs.longitude };
    if (prefs.cidade) return { cidade: prefs.cidade };
    throw new ErroApi(422, 'SEM_LOCALIZACAO', 'Sem localização. Escolha uma cidade.');
  }

  /**
   * Com latitude, longitude ou cidade no pedido, usa-os tal como vêm (quem valida é a Weather SAPI: 422
   * VALIDACAO ou SEM_LOCALIZACAO). Sem nenhum, usa a localização guardada.
   */
  return async function resolverLocalizacao(req) {
    const pedido = {
      latitude: valorDaQuery(req.query.latitude),
      longitude: valorDaQuery(req.query.longitude),
      cidade: valorDaQuery(req.query.cidade),
    };
    const temParametros = Object.values(pedido).some((v) => v !== undefined);
    return temParametros ? pedido : localGuardado(req);
  };
}

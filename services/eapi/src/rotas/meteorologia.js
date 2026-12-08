// GET /api/v1/weather (SUG-03) e GET /api/v1/locations (SUG-04). Contrato: contracts/openapi.yaml.
// Leituras diretas à Weather SAPI (regra 2), para o ecrã Hoje:
// - «Weather unavailable» → «Try again» chama o /weather sem parâmetros. Decisão «Localização guardada
//   no Try again e cidade com coordenadas»: a EAPI usa a localização guardada (Account PAPI), porque a
//   app não conhece as coordenadas (o GET /me/preferences não as devolve, NFR-05);
// - «Location denied» → «Choose city» procura cidades no /locations e grava com o PUT /me/location.
import express from 'express';
import { ErroApi, naoAutenticado } from '@garms/common';

/**
 * Valor de texto da query, ou undefined se não vier, vier vazio (?latitude=) ou repetido (?a=1&a=2, que o
 * Express dá como lista): um parâmetro vazio não pode impedir o uso da localização guardada.
 */
const valorDaQuery = (valor) => (typeof valor === 'string' && valor.trim() !== '' ? valor : undefined);

/**
 * @param {{
 *   weatherSapi: ReturnType<typeof import('../weatherSapi.js').criarClienteWeatherSapi>,
 *   accountPapi: ReturnType<typeof import('../accountPapi.js').criarClienteAccountPapi>,
 *   cache: { apagar: (sub: string) => Promise<void> },
 * }} dependencias
 */
export function rotasMeteorologia({ weatherSapi, accountPapi, cache }) {
  const router = express.Router();

  /** Onde pedir a previsão sem parâmetros: as coordenadas guardadas, ou a cidade, ou 422. */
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

  // SUG-03. 200 | 401 | 422 | 503
  router.get('/weather', async (req, res) => {
    const pedido = {
      latitude: valorDaQuery(req.query.latitude),
      longitude: valorDaQuery(req.query.longitude),
      cidade: valorDaQuery(req.query.cidade),
    };
    const temParametros = Object.values(pedido).some((v) => v !== undefined);
    res.json(await weatherSapi.obterPrevisao(temParametros ? pedido : await localGuardado(req)));
  });

  // SUG-04. A validação (mínimo 2 letras) é da Weather SAPI: 422 PESQUISA_CURTA. 200 | 401 | 422 | 503
  router.get('/locations', async (req, res) => {
    res.json(await weatherSapi.procurarCidades(valorDaQuery(req.query.q) ?? ''));
  });

  return router;
}

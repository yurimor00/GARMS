// GET /api/v1/weather (SUG-03) e GET /api/v1/locations (SUG-04). Contrato: contracts/openapi.yaml.
// Leituras diretas à Weather SAPI (regra 2), para o ecrã Hoje:
// - «Weather unavailable» → «Try again» chama o /weather sem parâmetros. Decisão «Localização guardada
//   no Try again e cidade com coordenadas»: a EAPI usa a localização guardada (Account PAPI), porque a
//   app não conhece as coordenadas (o GET /me/preferences não as devolve, NFR-05). A regra está em
//   ../localizacao.js, partilhada com o GET /today;
// - «Location denied» → «Choose city» procura cidades no /locations e grava com o PUT /me/location.
import express from 'express';
import { criarResolverLocalizacao, valorDaQuery } from '../localizacao.js';

/**
 * @param {{
 *   weatherSapi: ReturnType<typeof import('../weatherSapi.js').criarClienteWeatherSapi>,
 *   accountPapi: ReturnType<typeof import('../accountPapi.js').criarClienteAccountPapi>,
 *   cache: { apagar: (sub: string) => Promise<void> },
 * }} dependencias
 */
export function rotasMeteorologia({ weatherSapi, accountPapi, cache }) {
  const router = express.Router();
  const resolverLocalizacao = criarResolverLocalizacao({ accountPapi, cache });

  // SUG-03. 200 | 401 | 422 | 503
  router.get('/weather', async (req, res) => {
    res.json(await weatherSapi.obterPrevisao(await resolverLocalizacao(req)));
  });

  // SUG-04. A validação (mínimo 2 letras) é da Weather SAPI: 422 PESQUISA_CURTA. 200 | 401 | 422 | 503
  router.get('/locations', async (req, res) => {
    res.json(await weatherSapi.procurarCidades(valorDaQuery(req.query.q) ?? ''));
  });

  return router;
}

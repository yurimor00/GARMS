// GET /api/v1/today (SUG-01): o ecrã Hoje num só pedido. Contrato: contracts/openapi.yaml 2.0.8.
// Decisão «Today sem Recommendation Service»: cada parte falha sozinha (regra 7).
// - meteorologia: leitura direta à Weather SAPI (regra 2), com a localização resolvida como no GET /weather.
//   Se o serviço do tempo falhar, vem null (ecrã «Meteorologia indisponível»); os 422 (sem localização,
//   cidade não encontrada, coordenadas inválidas) passam para a app, que mostra «Escolher cidade».
// - sugestao: viria do Recommendation Service, que o grupo deixou fora da entrega. É sempre null.
// - proximosEventos: viriam da Planner PAPI, que não existe. É sempre [] (o cartão «Coming up» fica escondido).
import express from 'express';
import { criarResolverLocalizacao } from '../localizacao.js';

/**
 * @param {{
 *   weatherSapi: ReturnType<typeof import('../weatherSapi.js').criarClienteWeatherSapi>,
 *   accountPapi: ReturnType<typeof import('../accountPapi.js').criarClienteAccountPapi>,
 *   cache: { apagar: (sub: string) => Promise<void> },
 * }} dependencias
 */
export function rotasHoje({ weatherSapi, accountPapi, cache }) {
  const router = express.Router();
  const resolverLocalizacao = criarResolverLocalizacao({ accountPapi, cache });

  /** Previsão, ou null se o serviço do tempo falhar (503 METEO_INDISPONIVEL). Os outros erros sobem. */
  async function meteorologiaOuNull(req, local) {
    try {
      return await weatherSapi.obterPrevisao(local);
    } catch (erro) {
      if (erro?.codigo !== 'METEO_INDISPONIVEL') throw erro;
      req.log?.warn({ causa: erro.causa }, 'GET /today: meteorologia indisponível; responde com meteorologia = null');
      return null;
    }
  }

  // SUG-01. 200 | 401 | 422 | 503 (só da autenticação ou da Account PAPI)
  router.get('/today', async (req, res) => {
    // A localização resolve-se antes: um 422 (ou 401 de conta apagada) é do pedido, não do serviço do tempo
    const local = await resolverLocalizacao(req);
    const meteorologia = await meteorologiaOuNull(req, local);
    res.json({ meteorologia, sugestao: null, proximosEventos: [] });
  });

  return router;
}

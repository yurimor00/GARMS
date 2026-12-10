// /api/v1/wear-logs: registar o conjunto usado num dia (POST, HIS-01, SCRUM-33), consultar o histórico
// (GET, HIS-02, SCRUM-34) e as estatísticas (GET /wear-logs/stats, HIS-03, SCRUM-35). Contrato: contracts/openapi.yaml.
//
// Decisão SCRUM-33: a Planner PAPI não existe, por isso a EAPI encaminha para a Wardrobe PAPI (ver
// contracts/ALTERACOES.md). A EAPI não tem regras do histórico: a Wardrobe PAPI valida o corpo (data não
// futura, idConjunto) e a Wardrobe SAPI confirma a posse e copia o nome e as peças do conjunto.
//
// O contrato pede que, se a data for hoje, o registo guarde também o tempo. A EAPI já sabe obter o tempo
// do utilizador (como no GET /today: localização guardada → Weather SAPI), por isso junta-o ao pedido.
// Se o tempo falhar (sem localização, serviço em baixo), o registo faz-se na mesma, sem tempo.
import express from 'express';
import { criarResolverLocalizacao } from '../localizacao.js';

const SEM_TEMPO = Object.freeze({ condicaoMeteo: null, temperatura: null });

/** Data de hoje em UTC ("AAAA-MM-DD"), a mesma que a Wardrobe PAPI usa. */
export const hojeUtc = (agora = new Date()) => agora.toISOString().slice(0, 10);

/**
 * @param {{
 *   wardrobePapi: ReturnType<typeof import('../wardrobePapi.js').criarClienteWardrobePapi>,
 *   weatherSapi: ReturnType<typeof import('../weatherSapi.js').criarClienteWeatherSapi>,
 *   accountPapi: ReturnType<typeof import('../accountPapi.js').criarClienteAccountPapi>,
 *   cache: { apagar: (sub: string) => Promise<void> },
 * }} dependencias
 */
export function rotasRegistosUso({ wardrobePapi, weatherSapi, accountPapi, cache }) {
  const router = express.Router();
  const resolverLocalizacao = criarResolverLocalizacao({ accountPapi, cache });

  /** { condicaoMeteo, temperatura } de hoje, ou ambos a null se não for possível obter o tempo. */
  async function tempoDeHoje(req) {
    try {
      const local = await resolverLocalizacao(req);
      const { estado, temperatura } = await weatherSapi.obterPrevisao(local);
      return {
        condicaoMeteo: typeof estado === 'string' ? estado : null,
        temperatura: typeof temperatura === 'number' ? temperatura : null,
      };
    } catch (erro) {
      req.log?.warn(
        { codigo: erro?.codigo, causa: erro?.causa ?? erro?.message },
        'POST /wear-logs: sem o tempo de hoje; o registo fica sem tempo',
      );
      return SEM_TEMPO;
    }
  }

  // HIS-02: 200 RegistoUso[] | 401 | 422 | 503. O período (from, to) é validado pela Wardrobe PAPI.
  router.get('/wear-logs', async (req, res) => {
    const periodo = {};
    if (req.query.from !== undefined) periodo.from = req.query.from;
    if (req.query.to !== undefined) periodo.to = req.query.to;
    res.json(await wardrobePapi.listarRegistosUso(req.idUtilizador, periodo));
  });

  // HIS-03: 200 Estatisticas | 401 | 422 | 503. O periodo (30d ou 90d) é validado pela Wardrobe PAPI.
  router.get('/wear-logs/stats', async (req, res) => {
    const { periodo } = req.query;
    res.json(await wardrobePapi.obterEstatisticasUso(req.idUtilizador, periodo === undefined ? undefined : String(periodo)));
  });
 
  // HIS-01: 201 { idRegistoUso } | 401 | 404 | 422 | 503
  router.post('/wear-logs', async (req, res) => {
    const corpo = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const { idConjunto, dataUso } = corpo;
    const ehHoje = dataUso === undefined || dataUso === hojeUtc();
    const tempo = ehHoje ? await tempoDeHoje(req) : SEM_TEMPO;

    const criado = await wardrobePapi.registarUso(req.idUtilizador, {
      idConjunto,
      ...(dataUso !== undefined ? { dataUso } : {}),
      ...tempo,
    });
    res.status(201).json({ idRegistoUso: criado.idRegistoUso });
  });

  return router;
}
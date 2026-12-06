// Regras da Weather SAPI: cache da previsão, locais seguidos e atualização periódica.
// Não tem tabelas: tudo o que guarda está no Redis, partilhado por todas as réplicas, e é recuperável do
// Open-Meteo (se o Redis perder tudo, a próxima previsão volta a ser pedida).
//
// Chaves no Redis (todas com TTL, como manda o redis.conf do projeto):
//   meteo:previsao:{local}   JSON da Meteorologia             30 min   cache do GET /forecast
//   meteo:publicada:{local}  último weather.updated publicado 7 dias   para saber se a previsão «mudou»
//   meteo:seguidos           sorted set local → último pedido 7 dias   locais que o job atualiza
// {local} é a chave de locais.js ("37.74,-25.67"). As coordenadas não vão para os logs (dado pessoal).
//
// Decisões do SCRUM-125 (notas no Obsidian):
// - «Meteorologia sem cache se o Redis falhar»: o Redis é só aceleração. Se falhar, a previsão vem do
//   Open-Meteo na mesma e fica um warn no log.
// - «Locais seguidos por pedidos e por evento»: cada GET /forecast e cada user.location.updated registam o
//   local; um local sem pedidos há 7 dias deixa de ser seguido.
// - «Mudança relevante da previsão»: o weather.updated só sai se mudar o estado, o mín./máx. ao grau ou a
//   chuva em degraus de 10 %.
import { chaveLocal, coordenadasDaChave } from './locais.js';
import { meteoIndisponivel } from './openMeteo.js';

export const TTL_PREVISAO_S = 30 * 60;
export const SETE_DIAS_S = 7 * 24 * 60 * 60;
export const CHAVE_SEGUIDOS = 'meteo:seguidos';
const chavePrevisao = (local) => `meteo:previsao:${local}`;
const chavePublicada = (local) => `meteo:publicada:${local}`;

/** A previsão mudou o suficiente para avisar o Recommendation Service? (sem anterior: sim) */
export function mudouRelevante(anterior, atual) {
  if (!anterior) return true;
  return (
    anterior.estado !== atual.estado ||
    Math.round(anterior.min) !== Math.round(atual.min) ||
    Math.round(anterior.max) !== Math.round(atual.max) ||
    Math.floor(anterior.chuva / 10) !== Math.floor(atual.chuva / 10)
  );
}

/**
 * @param {{
 *   openMeteo: ReturnType<typeof import('./openMeteo.js').criarClienteOpenMeteo>,
 *   redis: import('redis').RedisClientType,
 *   eventos: { publicar: (tipo: string, evento: object) => Promise<object> },
 *   logger: import('pino').Logger,
 *   agora?: () => number,
 * }} opcoes
 */
export function criarServicoMeteorologia({ openMeteo, redis, eventos, logger, agora = Date.now }) {
  /** Corre uma operação no Redis; se falhar, regista um warn e devolve `seFalhar` (o Redis é opcional). */
  async function semFalhar(descricao, operacao, seFalhar = null) {
    try {
      return await operacao();
    } catch (erro) {
      logger.warn({ erro: erro.message }, `Redis indisponível (${descricao}): a continuar sem cache`);
      return seFalhar;
    }
  }

  async function lerJson(chave) {
    const texto = await redis.get(chave);
    return texto ? JSON.parse(texto) : null;
  }

  /** Regista (ou renova) um local seguido. Lança se o Redis falhar: quem chama decide o que fazer. */
  async function seguir(local) {
    await redis.zAdd(CHAVE_SEGUIDOS, { score: agora(), value: local });
    await redis.expire(CHAVE_SEGUIDOS, SETE_DIAS_S);
  }

  return {
    /** GET /forecast: da cache se houver; senão do Open-Meteo, e guarda. Regista o local como seguido. */
    async previsao(latitude, longitude) {
      const local = chaveLocal(latitude, longitude);
      await semFalhar('registar local seguido', () => seguir(local));

      const emCache = await semFalhar('ler a cache', () => lerJson(chavePrevisao(local)));
      if (emCache) {
        logger.debug('previsão servida da cache');
        return emCache;
      }

      // Pede as coordenadas arredondadas: assim a previsão guardada é a mesma para toda a zona
      const { latitude: lat, longitude: lon } = coordenadasDaChave(local);
      const meteorologia = await openMeteo.previsao(lat, lon);
      await semFalhar('guardar na cache', () =>
        redis.set(chavePrevisao(local), JSON.stringify(meteorologia), { EX: TTL_PREVISAO_S }),
      );
      return meteorologia;
    },

    /** GET /geocoding: não vai para a cache (pesquisas variadas, pouco repetidas). */
    procurarCidades: (texto) => openMeteo.procurarCidades(texto),

    /** user.location.updated: passa a seguir o local. Lança se o Redis falhar, para o evento ser repetido. */
    async seguirLocal(latitude, longitude) {
      await seguir(chaveLocal(latitude, longitude));
    },

    /**
     * POST /jobs/refresh-forecasts (CronJob de 30 em 30 min): atualiza a previsão de cada local seguido e
     * publica weather.updated quando mudou. Se o Open-Meteo falhar em todos os locais, lança o 503
     * (a cache antiga mantém-se, como diz o contrato).
     * @returns {Promise<{ locais: number, alterados: number }>}
     */
    async atualizarSeguidos() {
      const limite = agora() - SETE_DIAS_S * 1000;
      const locais = await semFalhar(
        'ler locais seguidos',
        async () => {
          await redis.zRemRangeByScore(CHAVE_SEGUIDOS, '-inf', limite); // esquecidos há mais de 7 dias
          return redis.zRange(CHAVE_SEGUIDOS, 0, -1);
        },
        [],
      );

      let alterados = 0;
      let falhasMeteo = 0;
      for (const local of locais) {
        const coordenadas = coordenadasDaChave(local);
        if (!coordenadas) continue; // não acontece (só escrevemos chaves válidas), mas não rebenta o job

        let meteorologia;
        try {
          meteorologia = await openMeteo.previsao(coordenadas.latitude, coordenadas.longitude);
        } catch {
          falhasMeteo += 1;
          continue;
        }
        await semFalhar('guardar na cache', () =>
          redis.set(chavePrevisao(local), JSON.stringify(meteorologia), { EX: TTL_PREVISAO_S }),
        );

        const anterior = await semFalhar('ler a última publicada', () => lerJson(chavePublicada(local)));
        if (!mudouRelevante(anterior, meteorologia)) continue;
        try {
          // Não é de um utilizador: idUtilizador null. O Recommendation Service encontra quem está na zona.
          await eventos.publicar('weather.updated', { idUtilizador: null, data: { locationKey: local, ...meteorologia } });
        } catch (erro) {
          // Não guarda como publicada: na próxima volta a tentar
          logger.error({ erro: erro.message }, 'weather.updated não publicado');
          continue;
        }
        alterados += 1;
        await semFalhar('guardar a última publicada', () =>
          redis.set(chavePublicada(local), JSON.stringify(meteorologia), { EX: SETE_DIAS_S }),
        );
      }

      logger.info({ locais: locais.length, alterados, falhasMeteo }, 'previsões dos locais seguidos atualizadas');
      if (locais.length > 0 && falhasMeteo === locais.length) {
        throw meteoIndisponivel();
      }
      return { locais: locais.length, alterados };
    },
  };
}

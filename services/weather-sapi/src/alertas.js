// SUG-07: alertas meteorológicos do Tomorrow.io (POST /alerts, chamado pela EAPI depois de validar a assinatura).
// A Weather SAPI é o adaptador dos fornecedores de meteorologia: traduz o corpo do Tomorrow.io para o evento
// weather.alert do GARMS (decisão «Weather SAPI traduz o alerta do Tomorrow.io»).
//
// Corpo do Tomorrow.io: { data: { alert: {id, name}, locations: [{id}], notification: {type, title, description},
// event: {startTime?, endTime?} } }. notification.type é a fase: PRIOR, START, END ou PUBLISH.
//
// Decisão «alertId estável e chave de repetidos separada»:
// - alertId (no evento e na resposta) = alert.id, igual em todas as fases: a app usa-o para mostrar, atualizar e
//   tirar o aviso;
// - chave de repetidos (só no Redis, 24 h) = alert.id + início (ou fim) + fase + local.
// Decisão «Falhas e detalhes dos alertas»: se o Redis falhar, publica na mesma (um aviso repetido é melhor do que
// um perdido; a app ignora um alertId que já mostra).
//
// Decisão «Alertas ativos guardados no Redis»: cada alerta publicado fica num hash por local,
// meteo:alertas-ativos:{locationKey} (campo = alertId), até à hora do fim (sem fim, 24 h); o END apaga-o.
// O GET /alerts/active lê-o, para a EAPI mandar os alertas ainda ativos a quem se liga ao /ws.
import { ErroApi, validacao } from '@garms/common';
import { lerEntradasTomorrow } from './cobertura.js';
import { chaveLocal } from './locais.js';

export const FASES = ['PRIOR', 'START', 'END', 'PUBLISH'];
export const TTL_REPETIDOS_S = 24 * 60 * 60;
export const TTL_ATIVO_SEM_FIM_S = 24 * 60 * 60;
const chaveRepetido = (texto) => `meteo:alerta:${texto}`;
export const chaveAtivos = (locationKey) => `meteo:alertas-ativos:${locationKey}`;

/** Segundos até o alerta deixar de estar ativo: até ao fim, ou 24 h sem fim. 0 ou menos se já acabou. */
export function segundosAtivo(fim, agora) {
  return fim ? Math.ceil((Date.parse(fim) - agora) / 1000) : TTL_ATIVO_SEM_FIM_S;
}

/** Ordem do GET /alerts/active: pelo início (sem início, no fim), e depois pelo alertId. */
function porInicio(a, b) {
  const ia = a.inicio ? Date.parse(a.inicio) : Infinity;
  const ib = b.inicio ? Date.parse(b.inicio) : Infinity;
  return ia === ib ? a.alertId.localeCompare(b.alertId) : ia - ib;
}

/**
 * TOMORROW_LOCAIS → Map id do local no Tomorrow.io → locationKey. Vários locais separados por ";".
 *   "garms-ponta-delgada=37.74,-25.67|Ponta Delgada|Portugal" → Map { 'garms-ponta-delgada' => '37.74,-25.67' }
 * O formato é lido em cobertura.js (o nome e o país servem as cidades que se podem escolher).
 * @param {string | undefined} texto
 * @returns {Map<string, string>} lança se uma entrada estiver mal escrita (falha no arranque)
 */
export function lerLocaisTomorrow(texto) {
  return new Map(lerEntradasTomorrow(texto).map(({ id, locationKey }) => [id, locationKey]));
}

const texto = (valor) => (typeof valor === 'string' && valor.trim() !== '' ? valor.trim() : null);
const instante = (valor) => (texto(valor) && !Number.isNaN(Date.parse(valor)) ? valor : null);

/**
 * Valida e lê os campos que o GARMS usa do corpo do Tomorrow.io.
 * @returns {{ alertId: string, fase: string, titulo: string, descricao: string | null, inicio: string | null,
 *   fim: string | null, idsLocais: string[] }} lança 422 VALIDACAO se faltar o essencial
 */
export function lerAlertaTomorrow(corpo) {
  const dados = corpo?.data;
  const campos = [];
  const alertId = texto(dados?.alert?.id);
  if (!alertId) campos.push({ campo: 'data.alert.id', erro: 'obrigatório' });
  const fase = typeof dados?.notification?.type === 'string' ? dados.notification.type.toUpperCase() : null;
  if (!FASES.includes(fase)) campos.push({ campo: 'data.notification.type', erro: `tem de ser um de: ${FASES.join(', ')}` });
  const locais = dados?.locations;
  const idsLocais = Array.isArray(locais) ? locais.map((l) => texto(l?.id)).filter(Boolean) : [];
  if (idsLocais.length === 0) campos.push({ campo: 'data.locations', erro: 'tem de ter pelo menos um local com id' });
  if (campos.length) throw validacao(campos);

  return {
    alertId,
    fase,
    // Sem título: o nome do alerta (o fornecedor manda sempre um dos dois)
    titulo: texto(dados.notification.title) ?? texto(dados.alert.name) ?? 'Alerta meteorológico',
    descricao: texto(dados.notification.description),
    inicio: instante(dados.event?.startTime),
    fim: instante(dados.event?.endTime),
    idsLocais,
  };
}

/**
 * @param {{
 *   locais: Map<string, string>,
 *   redis: import('redis').RedisClientType,
 *   eventos: { publicar: (tipo: string, evento: object) => Promise<object> },
 *   logger: import('pino').Logger,
 *   relogio?: () => number,
 * }} opcoes
 */
export function criarServicoAlertas({ locais, redis, eventos, logger, relogio = Date.now }) {
  /** true se é a primeira vez (ou se o Redis falhou: na dúvida, publica). */
  async function primeiraVez(chave) {
    try {
      return (await redis.set(chaveRepetido(chave), '1', { NX: true, EX: TTL_REPETIDOS_S })) !== null;
    } catch (erro) {
      logger.warn({ erro: erro.message }, 'Redis indisponível ao verificar alertas repetidos: a publicar na mesma');
      return true;
    }
  }

  /** Guarda (ou apaga, no END) o alerta ativo do local. Nunca lança: sem Redis, só fica um aviso no log. */
  async function guardarAtivo(locationKey, { alertId, fase, titulo, descricao, inicio, fim }) {
    const chave = chaveAtivos(locationKey);
    try {
      const agora = relogio();
      const segundos = segundosAtivo(fim, agora);
      if (fase === 'END' || segundos <= 0) {
        await redis.hDel(chave, alertId);
        return;
      }
      const expiraEm = agora + segundos * 1000;
      await redis.hSet(chave, alertId, JSON.stringify({ alertId, fase, titulo, descricao, inicio, fim, expiraEm }));
      // O hash dura até ao fim do alerta mais longo: NX dá o primeiro prazo, GT só o aumenta
      await redis.expire(chave, segundos, 'NX');
      await redis.expire(chave, segundos, 'GT');
    } catch (erro) {
      logger.warn({ erro: erro.message, alertId }, 'Redis indisponível: alerta ativo não guardado');
    }
  }

  return {
    /**
     * GET /alerts/active: alertas ainda ativos no local destas coordenadas (os que já passaram do fim saem).
     * @returns {Promise<object[]>} lança 503 SERVICO_INDISPONIVEL se o Redis falhar
     */
    async ativos(latitude, longitude) {
      let guardados;
      try {
        guardados = await redis.hGetAll(chaveAtivos(chaveLocal(latitude, longitude)));
      } catch (erro) {
        logger.warn({ erro: erro.message }, 'Redis indisponível ao ler os alertas ativos');
        throw new ErroApi(503, 'SERVICO_INDISPONIVEL', 'Não foi possível ler os alertas ativos.');
      }
      const agora = relogio();
      return Object.values(guardados ?? {})
        .map((texto) => {
          try {
            return JSON.parse(texto);
          } catch {
            return null;
          }
        })
        .filter((a) => a && typeof a.alertId === 'string' && a.expiraEm > agora)
        .map(({ alertId, fase, titulo, descricao, inicio, fim }) => ({
          alertId,
          fase,
          titulo,
          descricao: descricao ?? null,
          inicio: inicio ?? null,
          fim: fim ?? null,
        }))
        .sort(porInicio);
    },

    /**
     * POST /alerts: traduz o corpo do Tomorrow.io e publica um weather.alert por local conhecido.
     * @returns {Promise<{ alertId: string, estado: 'aceite' | 'repetido_ignorado' | 'local_desconhecido' }>}
     */
    async registar(corpo) {
      const alerta = lerAlertaTomorrow(corpo);
      const { alertId, fase, titulo, descricao, inicio, fim } = alerta;

      const conhecidos = alerta.idsLocais.filter((id) => locais.has(id));
      if (conhecidos.length === 0) {
        // O fornecedor não repete: responde 202 na mesma e deixa o aviso para se corrigir o TOMORROW_LOCAIS
        logger.warn({ alertId, locais: alerta.idsLocais }, 'alerta de um local que não está no TOMORROW_LOCAIS: ignorado');
        return { alertId, estado: 'local_desconhecido' };
      }

      let publicados = 0;
      for (const id of conhecidos) {
        const locationKey = locais.get(id);
        const chave = `${alertId}|${inicio ?? fim ?? ''}|${fase}|${locationKey}`;
        if (!(await primeiraVez(chave))) {
          logger.info({ alertId, fase }, 'alerta repetido: ignorado');
          continue;
        }
        try {
          // Não é de um utilizador: idUtilizador null. A EAPI escolhe quem está nesse local (PR do /ws).
          await eventos.publicar('weather.alert', {
            idUtilizador: null,
            data: { alertId, locationKey, fase, titulo, descricao, inicio, fim },
          });
        } catch (erro) {
          // Esquece a chave, para uma nova tentativa não ser tomada por repetida
          await redis.del(chaveRepetido(chave)).catch(() => {});
          logger.error({ erro: erro.message, alertId }, 'weather.alert não publicado');
          throw new ErroApi(503, 'SERVICO_INDISPONIVEL', 'Não foi possível publicar o alerta.');
        }
        publicados += 1;
        logger.info({ alertId, fase }, 'weather.alert publicado');
        await guardarAtivo(locationKey, alerta);
      }

      return { alertId, estado: publicados > 0 ? 'aceite' : 'repetido_ignorado' };
    },
  };
}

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
import { ErroApi, validacao } from '@garms/common';
import { chaveLocal, coordenadasValidas } from './locais.js';

export const FASES = ['PRIOR', 'START', 'END', 'PUBLISH'];
export const TTL_REPETIDOS_S = 24 * 60 * 60;
const chaveRepetido = (texto) => `meteo:alerta:${texto}`;

/**
 * TOMORROW_LOCAIS → Map id do local no Tomorrow.io → locationKey. Vários locais separados por ";".
 *   "garms-ponta-delgada=37.74,-25.67" → Map { 'garms-ponta-delgada' => '37.74,-25.67' }
 * @param {string | undefined} texto
 * @returns {Map<string, string>} lança se uma entrada estiver mal escrita (falha no arranque)
 */
export function lerLocaisTomorrow(texto) {
  const locais = new Map();
  for (const entrada of (texto ?? '').split(';').map((e) => e.trim()).filter(Boolean)) {
    const [id, coordenadas] = entrada.split('=').map((p) => p?.trim());
    const [latitude, longitude] = (coordenadas ?? '').split(',').map(Number);
    if (!id || !coordenadasValidas(latitude, longitude)) {
      throw new Error(`TOMORROW_LOCAIS inválido: "${entrada}" (ex.: garms-ponta-delgada=37.74,-25.67)`);
    }
    locais.set(id, chaveLocal(latitude, longitude));
  }
  return locais;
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
 * }} opcoes
 */
export function criarServicoAlertas({ locais, redis, eventos, logger }) {
  /** true se é a primeira vez (ou se o Redis falhou: na dúvida, publica). */
  async function primeiraVez(chave) {
    try {
      return (await redis.set(chaveRepetido(chave), '1', { NX: true, EX: TTL_REPETIDOS_S })) !== null;
    } catch (erro) {
      logger.warn({ erro: erro.message }, 'Redis indisponível ao verificar alertas repetidos: a publicar na mesma');
      return true;
    }
  }

  return {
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
      }

      return { alertId, estado: publicados > 0 ? 'aceite' : 'repetido_ignorado' };
    },
  };
}

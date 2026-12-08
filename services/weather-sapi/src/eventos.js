// Eventos consumidos pela Weather SAPI (fila weather-sapi.events, deploy/rabbitmq/definitions.json).
//   user.location.updated {localizacaoAtiva, cidade?, latitude, longitude} (Account PAPI, SUG-05):
//   passa a seguir o local, para o job de 30 em 30 min o atualizar.
// Idempotente: registar duas vezes o mesmo local só renova a hora do último pedido.
// O registo do local no fornecedor de alertas fica para o SCRUM-103 (o plano gratuito só tem 1 local).
import { coordenadasValidas } from './locais.js';

export const FILA_EVENTOS = 'weather-sapi.events';

/**
 * @param {{ meteorologia: ReturnType<typeof import('./meteorologia.js').criarServicoMeteorologia>, logger: import('pino').Logger }} opcoes
 * @returns {(envelope: object) => Promise<void>} lança se o Redis falhar (o RabbitMQ entrega de novo)
 */
export function criarTratamentoEventos({ meteorologia, logger }) {
  return async function tratar(envelope) {
    if (envelope?.type !== 'user.location.updated') {
      logger.debug({ evento: envelope?.type }, 'evento ignorado (não é para a Weather SAPI)');
      return;
    }
    const { latitude, longitude } = envelope.data ?? {};
    if (latitude == null && longitude == null && envelope.data) {
      // Cidade escolhida sem coordenadas (SUG-05 aceita-a): não há sítio para seguir, e não é um erro
      logger.debug({ eventId: envelope.eventId }, 'user.location.updated sem coordenadas: nada a seguir');
      return;
    }
    if (!coordenadasValidas(latitude, longitude)) {
      // Nunca vai funcionar: não adianta repetir. Fica o aviso (sem as coordenadas, que são dado pessoal).
      logger.warn({ eventId: envelope.eventId }, 'user.location.updated sem coordenadas válidas: ignorado');
      return;
    }
    await meteorologia.seguirLocal(latitude, longitude);
  };
}

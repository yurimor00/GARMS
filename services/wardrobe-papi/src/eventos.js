// Eventos consumidos pela Wardrobe PAPI (fila wardrobe-papi.events, deploy/rabbitmq/definitions.json).
//   user.deleted (Account PAPI, PER-08): a conta foi eliminada. As peças, os conjuntos, o histórico e os
//   eventos já saíram de dw_principal por ON DELETE CASCADE; falta apagar as fotos no bucket, o que só a
//   Wardrobe SAPI pode fazer (regra 6): DELETE /photos?idUtilizador=.
// Idempotente: apagar as fotos de quem já não tem fotos não faz nada. Se a Wardrobe SAPI falhar, lança e o
// RabbitMQ entrega de novo (até ao x-delivery-limit; depois vai para a wardrobe-papi.events.dlq).

export const FILA_EVENTOS = 'wardrobe-papi.events';
export const EVENTO_CONTA_ELIMINADA = 'user.deleted';

/**
 * @param {{
 *   wardrobeSapi: { apagarFotosDoUtilizador: (idUtilizador: number) => Promise<void> },
 *   logger: import('pino').Logger,
 * }} dependencias
 * @returns {(envelope: object) => Promise<void>}
 */
export function criarTratamentoEventos({ wardrobeSapi, logger }) {
  return async function tratar(envelope) {
    if (envelope?.type !== EVENTO_CONTA_ELIMINADA) {
      logger.debug({ evento: envelope?.type }, 'evento ignorado (não é para a Wardrobe PAPI)');
      return;
    }
    const { idUtilizador } = envelope;
    if (!Number.isSafeInteger(idUtilizador) || idUtilizador < 1) {
      // Nunca vai funcionar: não adianta repetir
      logger.warn({ eventId: envelope.eventId }, 'user.deleted sem idUtilizador válido: ignorado');
      return;
    }
    await wardrobeSapi.apagarFotosDoUtilizador(idUtilizador);
    logger.info({ idUtilizador, eventId: envelope.eventId }, 'PER-08: fotos do utilizador apagadas');
  };
}
// Ligação ao RabbitMQ com reconexão automática, e publicação de eventos no exchange dw.events.
//
// Publicar (formato da folha de endpoints, separador «Eventos e WebSocket»):
// - Envelope: { eventId, type, version, occurredAt, correlationId, idUtilizador, data }. O type é também
//   a routing key (ex.: wardrobe.piece.changed). O correlationId vem do pedido HTTP em curso.
// - Mensagens persistentes, num canal com publisher confirms: o publicar só termina quando o broker
//   confirma que recebeu a mensagem (ou falha, se não confirmar em 5 s).
// - user.deleted exige uma fila com binding correspondente (AMQP mandatory + basic.return).
//   Um confirm positivo sem binding não é suficiente para concluir a eliminação.
// - O canal é criado só no primeiro evento: quem não publica (ex.: a EAPI) só usa a ligação.
//
// Consumir (consumir(fila, tratar)):
// - Cada serviço consumidor tem a sua fila durável (deploy/rabbitmq/definitions.json). Prefetch 10: o broker
//   não entrega mais de 10 mensagens por confirmar a cada consumidor.
// - Ack manual, só depois de o tratamento acabar. Se o tratamento falhar, nack com nova entrega: as filas
//   são quorum com x-delivery-limit, por isso é o broker que conta as tentativas e, ao fim do limite,
//   manda a mensagem para a dead-letter queue (dw.events.dlx → <fila>.dlq). Nada se perde em silêncio.
// - Uma mensagem que nem é JSON nunca vai funcionar: vai logo para a dead-letter queue, sem tentativas.
// - O tratamento corre com o correlationId do envelope, para os logs ligarem o evento ao pedido original.
// - Os tratamentos têm de ser idempotentes: a mesma mensagem pode chegar duas vezes.
// - Se a ligação cair, os consumidores voltam a ser registados quando ela volta.
// - Fila temporária (opção `temporaria`, só a EAPI): quando cada réplica tem de receber todas as mensagens
//   (ex.: weather.alert para o WebSocket). A fila é exclusiva (só desta ligação) e o broker apaga-a quando a
//   ligação fecha; é criada e ligada ao exchange a cada nova ligação. Não tem DLQ: se o tratamento falhar,
//   a mensagem é descartada (um aviso em tempo real que chega tarde já não serve).
import { randomUUID } from 'node:crypto';
import amqp from 'amqplib';
import { comCorrelationId, obterCorrelationId } from './contexto.js';

const ESPERA_INICIAL_MS = 1000;
const ESPERA_MAXIMA_MS = 30000;
const TEMPO_CONFIRMACAO_MS = 5000;
export const EXCHANGE_EVENTOS = 'dw.events';

// Eventos de segurança que nunca devem ser contabilizados como publicados sem destino.
const EVENTOS_COM_ROTA_OBRIGATORIA = new Set(['user.deleted']);

/**
 * Envelope de um evento do GARMS.
 * @param {string} tipo routing key (ex.: wardrobe.piece.changed)
 * @param {{ idUtilizador: number, data: object, version?: number }} evento
 */
export function criarEnvelope(tipo, { idUtilizador, data, version = 1 }) {
  return {
    eventId: randomUUID(),
    type: tipo,
    version,
    occurredAt: new Date().toISOString(),
    correlationId: obterCorrelationId() ?? null,
    idUtilizador,
    data,
  };
}

/**
 * @param {{ url: string, logger: import('pino').Logger, nomeLigacao?: string, exchange?: string }} opcoes
 */
export function criarLigacaoRabbit({ url, logger, nomeLigacao, exchange = EXCHANGE_EVENTOS }) {
  let ligacao = null;
  let canal = null; // Promise<ConfirmChannel> enquanto o canal estiver aberto (ou a abrir)
  let aFechar = false;
  let espera = ESPERA_INICIAL_MS;
  let temporizador = null;
  const consumidores = []; // { fila, tratar, prefetch }: voltam a ser registados a cada nova ligação

  async function ligar() {
    if (aFechar) return;
    try {
      ligacao = await amqp.connect(url, { clientProperties: { connection_name: nomeLigacao } });
      espera = ESPERA_INICIAL_MS;
      logger.info('ligado ao RabbitMQ');
      for (const consumidor of consumidores) iniciarConsumidor(ligacao, consumidor);

      ligacao.on('error', (erro) => logger.warn({ erro: erro.message }, 'erro na ligação ao RabbitMQ'));
      ligacao.on('close', () => {
        ligacao = null;
        canal = null;
        if (!aFechar) {
          logger.warn('ligação ao RabbitMQ fechada; a tentar de novo');
          agendar();
        }
      });
    } catch (erro) {
      ligacao = null;
      logger.warn({ erro: erro.message, proximaTentativaMs: espera }, 'não foi possível ligar ao RabbitMQ');
      agendar();
    }
  }

  function agendar() {
    clearTimeout(temporizador);
    temporizador = setTimeout(ligar, espera);
    temporizador.unref();
    espera = Math.min(espera * 2, ESPERA_MAXIMA_MS);
  }

  /** Canal com publisher confirms, aberto no primeiro evento e reaberto se fechar. */
  function obterCanal() {
    if (!ligacao) return Promise.reject(new Error('sem ligação ao RabbitMQ'));
    if (!canal) {
      canal = ligacao.createConfirmChannel().then((aberto) => {
        aberto.on('error', (erro) => logger.warn({ erro: erro.message }, 'erro no canal do RabbitMQ'));
        aberto.on('close', () => {
          canal = null;
        });
        return aberto;
      });
      canal.catch(() => {
        canal = null;
      });
    }
    return canal;
  }

  /**
   * Publica e espera pelo publisher confirm. Para eventos obrigatórios, basic.return
   * significa que não existe nenhuma fila com binding correspondente. Uma mensagem
   * devolvida pode ser também confirmada pelo broker: o return prevalece sobre o ack.
   * Confirms NÃO demonstram que um consumidor já processou a mensagem.
   */
  async function enviar(envelope) {
    const aberto = await obterCanal();
    const conteudo = Buffer.from(JSON.stringify(envelope));
    const exigirRota = EVENTOS_COM_ROTA_OBRIGATORIA.has(envelope.type);

    await new Promise((resolve, reject) => {
      let terminado = false;
      let limite;
      const limpar = () => {
        clearTimeout(limite);
        aberto.off('close', aoFechar);
        aberto.off('error', aoErro);
        if (exigirRota) aberto.off('return', aoDevolver);
      };
      const terminar = (erro) => {
        if (terminado) return;
        terminado = true;
        limpar();
        if (erro) reject(erro);
        else resolve();
      };
      const aoFechar = () => terminar(new Error('Canal RabbitMQ fechado antes da confirmação do evento.'));
      const aoErro = (erro) => terminar(erro);
      const aoDevolver = (mensagem) => {
        // Várias publicações podem partilhar o mesmo confirm channel.
        if (mensagem?.properties?.messageId !== envelope.eventId) return;
        terminar(new Error(`O evento ${envelope.type} não tem fila destinatária no RabbitMQ.`));
      };

      aberto.on('close', aoFechar);
      aberto.on('error', aoErro);
      if (exigirRota) aberto.on('return', aoDevolver);
      limite = setTimeout(
        () => terminar(new Error(`o RabbitMQ não confirmou o evento em ${TEMPO_CONFIRMACAO_MS} ms`)),
        TEMPO_CONFIRMACAO_MS,
      );
      limite.unref();

      try {
        aberto.publish(
          exchange,
          envelope.type,
          conteudo,
          {
            persistent: true,
            ...(exigirRota ? { mandatory: true } : {}),
            contentType: 'application/json',
            messageId: envelope.eventId,
            type: envelope.type,
            timestamp: Math.floor(Date.parse(envelope.occurredAt) / 1000),
            ...(envelope.correlationId ? { correlationId: envelope.correlationId } : {}),
          },
          (erro) => terminar(erro ?? null),
        );
      } catch (erro) {
        terminar(erro);
      }
    });
  }

  /** Abre um canal próprio para a fila e entrega cada mensagem a `tratar`. */
  async function iniciarConsumidor(ligacaoAtual, { fila: nome, tratar, prefetch, temporaria }) {
    let fila = nome;
    try {
      const canalConsumo = await ligacaoAtual.createChannel();
      canalConsumo.on('error', (erro) => logger.warn({ fila, erro: erro.message }, 'erro no canal de consumo'));
      if (temporaria) {
        // Nome com sufixo aleatório (vê-se no painel de gestão de que serviço é). Classic: as quorum não
        // podem ser exclusivas.
        fila = `${nome}.${randomUUID().slice(0, 8)}`;
        await canalConsumo.assertQueue(fila, { exclusive: true, durable: false, autoDelete: true, arguments: { 'x-queue-type': 'classic' } });
        for (const chave of temporaria) await canalConsumo.bindQueue(fila, exchange, chave);
      }
      await canalConsumo.prefetch(prefetch);
      await canalConsumo.consume(fila, (mensagem) => {
        if (mensagem) tratarMensagem(canalConsumo, fila, tratar, mensagem, Boolean(temporaria));
      });
      logger.info({ fila, ...(temporaria ? { temporaria } : {}) }, 'a consumir eventos');
    } catch (erro) {
      // Ex.: a fila não existe. A ligação volta a tentar quando for reaberta.
      logger.error({ fila, erro: erro.message }, 'não foi possível consumir a fila');
    }
  }

  async function tratarMensagem(canalConsumo, fila, tratar, mensagem, semNovaEntrega = false) {
    let envelope;
    try {
      envelope = JSON.parse(mensagem.content.toString('utf8'));
      if (envelope === null || typeof envelope !== 'object' || Array.isArray(envelope)) {
        throw new Error('Envelope de evento não é um objeto.');
      }
    } catch {
      logger.error({ fila, messageId: mensagem.properties.messageId }, 'envelope inválido: vai para a dead-letter queue');
      canalConsumo.nack(mensagem, false, false);
      return;
    }
    const contexto = { fila, evento: envelope.type, eventId: envelope.eventId };
    await comCorrelationId(envelope.correlationId, async () => {
      try {
        await tratar(envelope);
        canalConsumo.ack(mensagem);
        logger.debug(contexto, 'evento tratado');
      } catch (erro) {
        if (semNovaEntrega) {
          // Fila temporária: sem DLQ nem repetição (voltar a pôr na fila repetia-a sem fim)
          logger.warn({ ...contexto, erro: erro.message }, 'evento não tratado: descartado (fila temporária)');
          canalConsumo.nack(mensagem, false, false);
          return;
        }
        // Nova entrega: o broker conta as tentativas (x-delivery-limit) e manda para a DLQ no fim
        logger.warn({ ...contexto, erro: erro.message }, 'evento não tratado: vai ser entregue de novo');
        canalConsumo.nack(mensagem, false, true);
      }
    });
  }

  ligar();

  return {
    ligado: () => ligacao !== null,

    async verificar() {
      if (!ligacao) throw new Error('sem ligação ao RabbitMQ');
    },

    /**
     * Publica um evento e devolve o envelope. Lança se não houver ligação ou o broker não confirmar.
     * @param {string} tipo routing key (ex.: wardrobe.piece.changed)
     * @param {{ idUtilizador: number, data: object, version?: number }} evento
     */
    async publicar(tipo, evento) {
      const envelope = criarEnvelope(tipo, evento);
      await enviar(envelope);
      logger.debug({ evento: tipo, eventId: envelope.eventId }, 'evento publicado');
      return envelope;
    },

    /**
     * Como publicar, mas nunca lança: para depois de uma escrita já feita na BD, em que responder erro
     * levaria a app a repetir o pedido. Se falhar, regista um `error` com o eventId e o correlationId
     * (fica na agregação de logs) e devolve null.
     */
    async publicarSemFalhar(tipo, evento) {
      const envelope = criarEnvelope(tipo, evento);
      try {
        await enviar(envelope);
        logger.debug({ evento: tipo, eventId: envelope.eventId }, 'evento publicado');
        return envelope;
      } catch (erro) {
        logger.error(
          { evento: tipo, eventId: envelope.eventId, correlationId: envelope.correlationId, erro: erro.message },
          'evento não publicado (a escrita na BD já foi feita)',
        );
        return null;
      }
    },

    /**
     * Consome uma fila durável (já criada na topologia). Pode ser chamado antes de a ligação existir:
     * o consumidor começa assim que ligar, e volta a ser registado se a ligação cair.
     * @param {string} fila ex.: weather-sapi.events
     * @param {(envelope: object) => Promise<void>} tratar lança para pedir nova entrega
     * @param {{ prefetch?: number, temporaria?: string[] }} [opcoes]
     *   temporaria: routing keys (ex.: ['weather.alert']). Em vez de consumir a fila durável `fila`, cria uma
     *   fila exclusiva desta réplica, com `fila` como prefixo do nome, ligada ao exchange com estas chaves.
     */
    consumir(fila, tratar, { prefetch = 10, temporaria } = {}) {
      if (temporaria !== undefined && (!Array.isArray(temporaria) || temporaria.length === 0)) {
        throw new Error('consumir: temporaria tem de ser uma lista de routing keys');
      }
      const consumidor = { fila, tratar, prefetch, temporaria };
      consumidores.push(consumidor);
      if (ligacao) iniciarConsumidor(ligacao, consumidor);
    },

    async fechar() {
      aFechar = true;
      clearTimeout(temporizador);
      if (ligacao) await ligacao.close().catch(() => {});
    },
  };
}

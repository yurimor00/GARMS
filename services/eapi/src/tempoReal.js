// Tempo real (SUG-06, SCRUM-103): Socket.IO em /ws na EAPI. A app só recebe; todas as ações são REST.
//
// - Handshake: o access token do Auth0 em `auth.token`, validado com as mesmas regras do REST (regra 3). O sub
//   passa a idUtilizador (Redis ou POST /accounts) e a ligação entra na sala user:{idUtilizador}. O token só é
//   validado ao ligar; ao voltar a ligar, a app pede um token novo.
// - Só WebSocket (sem polling): cada cliente fica numa réplica desde o início, sem sticky sessions no Traefik.
// - weather.alert (Weather SAPI) chega a cada réplica pela sua fila temporária (decisão «Socket.IO com fila por
//   réplica»). Cada réplica olha só para as suas ligações e envia weather:alert a quem tem notificacoesAtivas e
//   a localização (arredondada a 2 casas) igual ao locationKey do alerta (decisão «Aviso só para quem está
//   ligado»). Uma cidade sem coordenadas não recebe avisos (limitação aceite).
// - Ao ligar (decisão «Alertas ativos guardados no Redis»): quem tem notificacoesAtivas e localização recebe logo
//   um weather:alert por cada alerta ainda ativo no seu local (GET /alerts/active da Weather SAPI). Assim, quem abre
//   a app ou recarrega a página durante um alerta também o vê. Se a Account PAPI ou a Weather SAPI falharem, a
//   ligação continua, só sem esses alertas.
import { Server } from 'socket.io';

export const CAMINHO_WS = '/ws';
export const EVENTO_ALERTA = 'weather:alert';
export const EVENTO_CONTA_ELIMINADA = 'user.deleted';
// Protecao de sessoes existentes: revalidacao de seguranca, independente do RabbitMQ.
export const INTERVALO_VERIFICACAO_CONTA_MS = 60 * 1000;

const arredondar = (valor) => (Math.round(valor * 100) / 100).toFixed(2);

/** Mesma chave da Weather SAPI (locais.js): "37.74,-25.67". null se não houver coordenadas. */
export function chaveLocal(latitude, longitude) {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  return `${arredondar(latitude)},${arredondar(longitude)}`;
}

/** Esta pessoa deve receber o aviso deste local? */
export function deveReceber(preferencias, locationKey) {
  return Boolean(preferencias?.notificacoesAtivas) && chaveLocal(preferencias.latitude, preferencias.longitude) === locationKey;
}

/** Só os campos que a app recebe (sem locationKey: a localização da pessoa não volta para a app). */
export function mensagemAlerta({ alertId, fase, titulo, descricao, inicio, fim }) {
  return { alertId, fase, titulo, descricao: descricao ?? null, inicio: inicio ?? null, fim: fim ?? null };
}

/**
 * @param {{
 *   servidorHttp: import('node:http').Server,
 *   verificarToken: (token: string) => Promise<object>,
 *   resolverId: (payload: object) => Promise<number>,
 *   accountPapi: { obterPreferencias: (idUtilizador: number) => Promise<object | null> },
 *   weatherSapi: { alertasAtivos: (latitude: number, longitude: number) => Promise<object[]> },
 *   logger: import('pino').Logger,
 *   revalidarConta?: ({ idUtilizador: number, authSub: string, log?: object }) => Promise<number>,
 *   intervaloVerificacaoContaMs?: number,
 * }} opcoes
 *   revalidarConta: injetado pela EAPI em producao (mesma verificacao autoritativa do REST).
 *   Opcional apenas para manter os testes isolados do SUG-06, anteriores ao SCRUM-49.
 */
export function criarTempoReal({
  servidorHttp, verificarToken, resolverId, accountPapi, weatherSapi, logger,
  revalidarConta = null,
  intervaloVerificacaoContaMs = INTERVALO_VERIFICACAO_CONTA_MS,
}) {
  if (revalidarConta !== null && typeof revalidarConta !== 'function') {
    throw new Error('revalidarConta tem de ser uma funcao quando configurada.');
  }
  if (revalidarConta && (!Number.isSafeInteger(intervaloVerificacaoContaMs) || intervaloVerificacaoContaMs < 1)) {
    throw new Error('intervaloVerificacaoContaMs invalido.');
  }
  const io = new Server(servidorHttp, { path: CAMINHO_WS, transports: ['websocket'], serveClient: false });

  io.use(async (socket, next) => {
    try {
      const payload = await verificarToken(socket.handshake.auth?.token);
      socket.data.idUtilizador = await resolverId(payload);
      // Guardar apenas a identidade necessaria para revalidar, nunca o token.
      socket.data.authSub = payload.sub;
      next();
    } catch (erro) {
      // A app lê o código em erro.data (ex.: NAO_AUTENTICADO → pede um token novo e volta a ligar)
      const falha = new Error(erro.message ?? 'Sessão inválida ou expirada.');
      falha.data = { codigo: erro.codigo ?? 'NAO_AUTENTICADO' };
      logger.debug({ codigo: falha.data.codigo, causa: erro.causa }, 'ligação ao /ws recusada');
      next(falha);
    }
  });

  /**
   * Alertas ainda ativos no local desta pessoa, só para esta ligação. Nunca lança.
   * @returns {Promise<number>} quantos foram enviados
   */
  async function enviarAtivos(socket) {
    const { idUtilizador } = socket.data;
    try {
      const preferencias = await accountPapi.obterPreferencias(idUtilizador);
      if (!preferencias?.notificacoesAtivas || chaveLocal(preferencias.latitude, preferencias.longitude) === null) return 0;
      const alertas = await weatherSapi.alertasAtivos(preferencias.latitude, preferencias.longitude);
      if (!socket.connected) return 0;
      for (const alerta of alertas) socket.emit(EVENTO_ALERTA, mensagemAlerta(alerta));
      if (alertas.length) logger.info({ idUtilizador, enviados: alertas.length }, 'alertas ativos enviados ao ligar');
      return alertas.length;
    } catch (erro) {
      logger.warn({ idUtilizador, erro: erro.causa ?? erro.message }, 'alertas ativos não enviados ao ligar');
      return 0;
    }
  }

  io.on('connection', (socket) => {
    const { idUtilizador, authSub } = socket.data;
    socket.join(`user:${idUtilizador}`);
    logger.debug({ idUtilizador }, 'ligado ao /ws');

    // Um evento user.deleted fecha imediatamente as sessoes ligadas a cada replica.
    // Se o RabbitMQ estiver indisponivel ou o evento se perder numa fila temporaria,
    // a verificacao periodica deteta a conta pendente e termina a ligacao.
    // Nunca ha consultas concorrentes para a mesma ligacao.
    if (revalidarConta) {
      let emCurso = false;
      const intervalo = setInterval(async () => {
        if (!socket.connected || emCurso) return;
        emCurso = true;
        try {
          const verificado = await revalidarConta({ idUtilizador, authSub, log: logger });
          if (verificado !== idUtilizador) throw new Error('Conta validada com identidade divergente.');
        } catch (erro) {
          logger.warn({ idUtilizador, codigo: erro?.codigo }, 'sessao /ws desligada: conta nao confirmada como ativa');
          socket.disconnect(true); // Falha fechada: 401, 503 ou resposta inesperada.
        } finally {
          emCurso = false;
        }
      }, intervaloVerificacaoContaMs);
      intervalo.unref?.();
      socket.once('disconnect', () => clearInterval(intervalo));
    }

    socket.data.alertasAtivos = enviarAtivos(socket);
  });

  return {
    io,

    /**
     * user.deleted: desligar todas as sessoes locais do utilizador, em TODOS os separadores.
     * Cada replica tem a sua fila RabbitMQ temporaria e trata o evento uma vez.
     * Idempotente: reentregas e eventos duplicados nao afetam outras contas.
     */
    async tratarEliminacao(envelope) {
      const idUtilizador = envelope?.idUtilizador;
      if (!Number.isSafeInteger(idUtilizador) || idUtilizador < 1) {
        logger.warn({ eventId: envelope?.eventId }, 'user.deleted sem idUtilizador valido: ignorado');
        return 0;
      }

      const sala = `user:${idUtilizador}`;
      const ligacoes = await io.local.in(sala).fetchSockets();
      io.local.in(sala).disconnectSockets(true);
      if (ligacoes.length) {
        logger.info({ idUtilizador, desligadas: ligacoes.length }, 'sessoes /ws encerradas por user.deleted');
      }
      return ligacoes.length;
    },

    /** Despachante da fila temporaria de cada replica da EAPI. */
    async tratarEvento(envelope) {
      if (envelope?.type === EVENTO_CONTA_ELIMINADA) return this.tratarEliminacao(envelope);
      if (envelope?.type === 'weather.alert') return this.tratarAlerta(envelope);
      logger.warn({ tipo: envelope?.type }, 'evento inesperado na fila eapi.ws');
      return 0;
    },

    /**
     * Consumidor do weather.alert (fila temporária desta réplica). Nunca lança: se falhar para uma pessoa
     * (Account PAPI em baixo), essa não recebe e as outras sim.
     * @returns {Promise<number>} quantas pessoas receberam o aviso
     */
    async tratarAlerta(envelope) {
      const dados = envelope?.data;
      if (!dados?.alertId || !dados.locationKey) {
        logger.warn({ eventId: envelope?.eventId }, 'weather.alert sem alertId ou locationKey: ignorado');
        return 0;
      }
      // Uma pessoa pode ter várias ligações (vários separadores): as preferências pedem-se uma vez
      const ids = new Set((await io.local.fetchSockets()).map((s) => s.data.idUtilizador));
      const mensagem = mensagemAlerta(dados);
      let enviados = 0;
      await Promise.all(
        [...ids].map(async (idUtilizador) => {
          try {
            const preferencias = await accountPapi.obterPreferencias(idUtilizador);
            if (!deveReceber(preferencias, dados.locationKey)) return;
            io.local.to(`user:${idUtilizador}`).emit(EVENTO_ALERTA, mensagem);
            enviados += 1;
          } catch (erro) {
            logger.warn({ idUtilizador, erro: erro.causa ?? erro.message }, 'weather:alert não enviado: sem preferências');
          }
        }),
      );
      logger.info({ alertId: dados.alertId, fase: dados.fase, ligados: ids.size, enviados }, 'weather:alert tratado');
      return enviados;
    },

    fechar: () => new Promise((resolve) => io.close(() => resolve())),
  };
}

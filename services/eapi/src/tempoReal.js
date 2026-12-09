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
 * }} opcoes
 */
export function criarTempoReal({ servidorHttp, verificarToken, resolverId, accountPapi, weatherSapi, logger }) {
  const io = new Server(servidorHttp, { path: CAMINHO_WS, transports: ['websocket'], serveClient: false });

  io.use(async (socket, next) => {
    try {
      const payload = await verificarToken(socket.handshake.auth?.token);
      socket.data.idUtilizador = await resolverId(payload);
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
    const { idUtilizador } = socket.data;
    socket.join(`user:${idUtilizador}`);
    logger.debug({ idUtilizador }, 'ligado ao /ws');
    socket.data.alertasAtivos = enviarAtivos(socket);
  });

  return {
    io,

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

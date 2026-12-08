// Ligação ao WebSocket /ws da EAPI (Socket.IO) para receber os alertas meteorológicos (SUG-06, SCRUM-103).
// A app só recebe por aqui; todas as ações continuam a ser REST.
//
// - Só WebSocket, sem polling (como a EAPI): cada ligação fica numa réplica desde o início.
// - O access token do Auth0 vai no handshake (auth.token). `auth` é uma função: o Socket.IO chama-a em cada
//   ligação e em cada nova tentativa, por isso uma ligação nova leva sempre um token válido.
// - Se a rede cair, o Socket.IO volta a ligar sozinho. Se a EAPI recusar o token (erro do middleware), o
//   Socket.IO não volta a tentar: a app pede um token novo ao Auth0 (sem cache) e tenta mais uma vez, como no
//   REST em caso de 401. Se voltar a falhar, desiste em silêncio: a app funciona na mesma, só sem alertas.
// - Com os dados falsos (VITE_DADOS_FALSOS=true) não há EAPI, por isso não se liga.
import { useAuth0 } from '@auth0/auth0-react';
import { useCallback, useEffect, useReducer } from 'react';
import { io } from 'socket.io-client';
import { config } from '../config.js';
import { alertasVisiveis, ESTADO_INICIAL, reduzirAlertas } from './alertas.js';

export const CAMINHO_WS = '/ws';
export const EVENTO_ALERTA = 'weather:alert';

/**
 * @param {{ ativo?: boolean, criarSocket?: typeof io }} [opcoes]  criarSocket: só nos testes, para um socket falso
 * @returns {{ alertas: object[], esconder: (alertId: string) => void }}
 */
export function useAlertasMeteo({ ativo = !config.dadosFalsos, criarSocket = io } = {}) {
  const { isAuthenticated, getAccessTokenSilently } = useAuth0();
  const [estado, despachar] = useReducer(reduzirAlertas, ESTADO_INICIAL);

  useEffect(() => {
    if (!ativo || !isAuthenticated) return undefined;

    let forcarRenovacao = false;
    let jaRenovou = false;

    const socket = criarSocket({
      path: CAMINHO_WS,
      transports: ['websocket'],
      auth: (responder) => {
        getAccessTokenSilently(forcarRenovacao ? { cacheMode: 'off' } : undefined).then(
          (token) => responder({ token }),
          // Sem token, a EAPI recusa a ligação e entra o connect_error abaixo
          () => responder({}),
        );
      },
    });

    socket.on('connect', () => {
      forcarRenovacao = false;
      jaRenovou = false;
    });
    socket.on('connect_error', () => {
      // socket.active: erro de rede, o Socket.IO tenta de novo sozinho
      if (socket.active || jaRenovou) return;
      jaRenovou = true;
      forcarRenovacao = true;
      socket.connect();
    });
    socket.on(EVENTO_ALERTA, (alerta) => despachar({ tipo: 'recebido', alerta }));

    return () => {
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [ativo, isAuthenticated, getAccessTokenSilently, criarSocket]);

  const esconder = useCallback((alertId) => despachar({ tipo: 'esconder', alertId }), []);

  return { alertas: alertasVisiveis(estado), esconder };
}

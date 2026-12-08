// Ligação ao /ws (SUG-06, SCRUM-103) com um socket falso: token no handshake, alertas, nova tentativa e fecho.
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAlertasMeteo } from '../src/tempoReal/useAlertasMeteo.js';

const auth0 = vi.hoisted(() => ({ estado: {} }));
vi.mock('@auth0/auth0-react', () => ({ useAuth0: () => auth0.estado }));

/** Socket falso com a parte da API do socket.io-client que o hook usa. */
function criarSocketFalso() {
  const ouvintes = {};
  const socket = {
    opcoes: null,
    active: false,
    on: vi.fn((evento, fn) => {
      ouvintes[evento] = fn;
      return socket;
    }),
    connect: vi.fn(),
    disconnect: vi.fn(),
    removeAllListeners: vi.fn(),
    emitir: (evento, ...args) => ouvintes[evento]?.(...args),
    /** Simula o Socket.IO a pedir o auth no handshake e devolve o que a app respondeu. */
    pedirAuth: () => new Promise((resolve) => socket.opcoes.auth(resolve)),
  };
  const criarSocket = vi.fn((opcoes) => {
    socket.opcoes = opcoes;
    return socket;
  });
  return { socket, criarSocket };
}

const ALERTA = { alertId: 'chuva-1', fase: 'START', titulo: 'Chuva forte', descricao: 'd', inicio: null, fim: null };

let getAccessTokenSilently;
beforeEach(() => {
  getAccessTokenSilently = vi.fn(async () => 'token-1');
  auth0.estado = { isAuthenticated: true, getAccessTokenSilently };
});
afterEach(cleanup);

describe('useAlertasMeteo', () => {
  it('liga ao /ws só por websocket e envia o access token no handshake', async () => {
    const { socket, criarSocket } = criarSocketFalso();
    renderHook(() => useAlertasMeteo({ ativo: true, criarSocket }));
    expect(criarSocket).toHaveBeenCalledTimes(1);
    expect(socket.opcoes).toMatchObject({ path: '/ws', transports: ['websocket'] });
    await expect(socket.pedirAuth()).resolves.toEqual({ token: 'token-1' });
    expect(getAccessTokenSilently).toHaveBeenCalledWith(undefined);
  });

  it('sem token, responde ao handshake sem token (a EAPI recusa)', async () => {
    getAccessTokenSilently.mockRejectedValueOnce(new Error('login_required'));
    const { socket, criarSocket } = criarSocketFalso();
    renderHook(() => useAlertasMeteo({ ativo: true, criarSocket }));
    await expect(socket.pedirAuth()).resolves.toEqual({});
  });

  it('weather:alert mostra o alerta e END tira-o', () => {
    const { socket, criarSocket } = criarSocketFalso();
    const { result } = renderHook(() => useAlertasMeteo({ ativo: true, criarSocket }));
    act(() => socket.emitir('weather:alert', ALERTA));
    expect(result.current.alertas).toEqual([ALERTA]);
    act(() => socket.emitir('weather:alert', { ...ALERTA, fase: 'END' }));
    expect(result.current.alertas).toEqual([]);
  });

  it('esconder() tira o alerta da faixa', () => {
    const { socket, criarSocket } = criarSocketFalso();
    const { result } = renderHook(() => useAlertasMeteo({ ativo: true, criarSocket }));
    act(() => socket.emitir('weather:alert', ALERTA));
    act(() => result.current.esconder('chuva-1'));
    expect(result.current.alertas).toEqual([]);
  });

  it('token recusado pela EAPI: pede um token novo sem cache e tenta mais uma vez só', async () => {
    const { socket, criarSocket } = criarSocketFalso();
    renderHook(() => useAlertasMeteo({ ativo: true, criarSocket }));

    socket.emitir('connect_error', new Error('Sessão inválida ou expirada.'));
    expect(socket.connect).toHaveBeenCalledTimes(1);
    await socket.pedirAuth();
    expect(getAccessTokenSilently).toHaveBeenLastCalledWith({ cacheMode: 'off' });

    socket.emitir('connect_error', new Error('Sessão inválida ou expirada.'));
    expect(socket.connect).toHaveBeenCalledTimes(1);
  });

  it('depois de ligar, uma recusa nova volta a ter direito a uma tentativa', () => {
    const { socket, criarSocket } = criarSocketFalso();
    renderHook(() => useAlertasMeteo({ ativo: true, criarSocket }));
    socket.emitir('connect_error', new Error('x'));
    socket.emitir('connect');
    socket.emitir('connect_error', new Error('x'));
    expect(socket.connect).toHaveBeenCalledTimes(2);
  });

  it('erro de rede (socket.active): deixa o Socket.IO tentar sozinho', () => {
    const { socket, criarSocket } = criarSocketFalso();
    renderHook(() => useAlertasMeteo({ ativo: true, criarSocket }));
    socket.active = true;
    socket.emitir('connect_error', new Error('xhr poll error'));
    expect(socket.connect).not.toHaveBeenCalled();
  });

  it('fecha a ligação ao desmontar', () => {
    const { socket, criarSocket } = criarSocketFalso();
    const { unmount } = renderHook(() => useAlertasMeteo({ ativo: true, criarSocket }));
    unmount();
    expect(socket.removeAllListeners).toHaveBeenCalled();
    expect(socket.disconnect).toHaveBeenCalled();
  });

  it('não liga com os dados falsos (inativo) nem sem sessão', () => {
    const { criarSocket } = criarSocketFalso();
    renderHook(() => useAlertasMeteo({ ativo: false, criarSocket }));
    auth0.estado = { isAuthenticated: false, getAccessTokenSilently };
    renderHook(() => useAlertasMeteo({ ativo: true, criarSocket }));
    expect(criarSocket).not.toHaveBeenCalled();
  });
});

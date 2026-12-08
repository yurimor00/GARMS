// Testes da opção «Eliminar conta» (SCRUM-99, PER-08): a app aberta no Perfil, com o Auth0 simulado e os
// dados falsos. O login recente (prompt=login) é do Auth0: aqui só se verifica que a app o pede.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App.jsx';
import { ErroApi } from '../src/api/cliente.js';
import { criarApiFalsa } from '../src/api/falsos/index.js';

const auth0 = vi.hoisted(() => ({ estado: {} }));
vi.mock('@auth0/auth0-react', () => ({ useAuth0: () => auth0.estado }));

function abrir(caminho = '/profile', api = criarApiFalsa({ atrasoMs: 0 })) {
  return render(
    <MemoryRouter initialEntries={[caminho]}>
      <App api={api} />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  auth0.estado = {
    isLoading: false,
    isAuthenticated: true,
    error: undefined,
    user: { sub: 'auth0|1', name: 'nomeTeste', email: 'nometeste@exemplo.pt' },
    loginWithRedirect: vi.fn(),
    logout: vi.fn(),
    getAccessTokenSilently: vi.fn(async () => 'token'),
  };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Perfil: Eliminar conta (SCRUM-99)', () => {
  it('o Perfil tem a opção «Eliminar conta»', async () => {
    abrir();
    expect(await screen.findByRole('button', { name: 'Eliminar conta' })).toBeTruthy();
  });

  it('passo 1: só continua depois de escrever ELIMINAR, e volta a pedir o login ao Auth0', async () => {
    const api = criarApiFalsa({ atrasoMs: 0 });
    const eliminar = vi.spyOn(api.conta, 'eliminar');
    abrir('/profile', api);

    fireEvent.click(await screen.findByRole('button', { name: 'Eliminar conta' }));
    const continuar = screen.getByRole('button', { name: 'Continuar' });
    expect(continuar.disabled).toBe(true);

    fireEvent.change(screen.getByLabelText(/Para continuar, escreve/), { target: { value: 'ELIMINAR' } });
    expect(continuar.disabled).toBe(false);
    fireEvent.click(continuar);

    expect(auth0.estado.loginWithRedirect).toHaveBeenCalledWith({
      authorizationParams: { prompt: 'login' },
      appState: { returnTo: '/profile?eliminar=confirmar' },
    });
    expect(eliminar).not.toHaveBeenCalled();
  });

  it('«Cancelar» fecha a confirmação sem eliminar nada', async () => {
    abrir();
    fireEvent.click(await screen.findByRole('button', { name: 'Eliminar conta' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByRole('button', { name: 'Continuar' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Eliminar conta' })).toBeTruthy();
    expect(auth0.estado.loginWithRedirect).not.toHaveBeenCalled();
  });

  it('passo 2: depois do login, elimina a conta (DELETE /me) e termina a sessão', async () => {
    const api = criarApiFalsa({ atrasoMs: 0 });
    const eliminar = vi.spyOn(api.conta, 'eliminar');
    abrir('/profile?eliminar=confirmar', api);

    fireEvent.click(await screen.findByRole('button', { name: 'Eliminar a minha conta' }));

    await waitFor(() => expect(auth0.estado.logout).toHaveBeenCalledTimes(1));
    expect(eliminar).toHaveBeenCalledTimes(1);
    expect(auth0.estado.logout).toHaveBeenCalledWith({ logoutParams: { returnTo: window.location.origin } });

    // Os dados da pessoa foram apagados
    const dados = await api.conta.exportar();
    expect(dados.pecas).toEqual([]);
    expect(dados.conjuntos).toEqual([]);
  });

  it('se a API falhar: mostra o erro e não termina a sessão', async () => {
    const api = criarApiFalsa({ atrasoMs: 0 });
    api.conta.eliminar = async () => {
      throw new ErroApi(502, 'AUTH_INDISPONIVEL', 'O serviço de autenticação não respondeu. Nada foi apagado.');
    };
    abrir('/profile?eliminar=confirmar', api);

    fireEvent.click(await screen.findByRole('button', { name: 'Eliminar a minha conta' }));

    expect(await screen.findByText('O serviço de autenticação não respondeu. Nada foi apagado.')).toBeTruthy();
    expect(auth0.estado.logout).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Eliminar a minha conta' }).disabled).toBe(false);
  });

  
  it('login já não é recente (401 REAUTENTICACAO_NECESSARIA): mostra o erro e deixa voltar a iniciar sessão', async () => {
    const api = criarApiFalsa({ atrasoMs: 0 });
    api.conta.eliminar = async () => {
      throw new ErroApi(401, 'REAUTENTICACAO_NECESSARIA', 'Volte a iniciar sessão para confirmar a eliminação da conta.');
    };
    abrir('/profile?eliminar=confirmar', api);

    fireEvent.click(await screen.findByRole('button', { name: 'Eliminar a minha conta' }));

    expect(await screen.findByText('Volte a iniciar sessão para confirmar a eliminação da conta.')).toBeTruthy();
    expect(auth0.estado.logout).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Iniciar sessão outra vez' }));
    expect(auth0.estado.loginWithRedirect).toHaveBeenCalledWith({
      authorizationParams: { prompt: 'login' },
      appState: { returnTo: '/profile?eliminar=confirmar' },
    });
  });

});
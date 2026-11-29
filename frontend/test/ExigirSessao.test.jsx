// Testes do ExigirSessao: redirecionar para o login, ou mostrar o conteúdo «semSessao» (SCRUM-118).
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ExigirSessao } from '../src/autenticacao/ExigirSessao.jsx';

const auth0 = vi.hoisted(() => ({ estado: {} }));
vi.mock('@auth0/auth0-react', () => ({ useAuth0: () => auth0.estado }));

function estado(extra = {}) {
  auth0.estado = { isLoading: false, isAuthenticated: false, error: undefined, loginWithRedirect: vi.fn(), ...extra };
}

function abrir(props, caminho = '/') {
  return render(
    <MemoryRouter initialEntries={[caminho]}>
      <ExigirSessao {...props}>
        <p>Conteúdo privado</p>
      </ExigirSessao>
    </MemoryRouter>,
  );
}

afterEach(cleanup);

describe('ExigirSessao', () => {
  it('com sessão: mostra o conteúdo privado (mesmo com «semSessao»)', () => {
    estado({ isAuthenticated: true });
    abrir({ semSessao: <p>Página pública</p> });
    expect(screen.getByText('Conteúdo privado')).toBeTruthy();
    expect(screen.queryByText('Página pública')).toBeNull();
  });

  it('sem sessão e sem «semSessao»: abre o login e volta depois à página pedida', () => {
    estado();
    abrir({}, '/wardrobe?pagina=2');
    expect(auth0.estado.loginWithRedirect).toHaveBeenCalledWith({ appState: { returnTo: '/wardrobe?pagina=2' } });
    expect(screen.getByRole('status').textContent).toMatch(/A iniciar sessão/);
  });

  it('sem sessão e com «semSessao»: mostra esse conteúdo e não abre o login', () => {
    estado();
    abrir({ semSessao: <p>Página pública</p> });
    expect(screen.getByText('Página pública')).toBeTruthy();
    expect(screen.queryByText('Conteúdo privado')).toBeNull();
    expect(auth0.estado.loginWithRedirect).not.toHaveBeenCalled();
  });

  it('a carregar o Auth0: mostra «A iniciar sessão…», ainda sem a página pública', () => {
    estado({ isLoading: true });
    abrir({ semSessao: <p>Página pública</p> });
    expect(screen.getByRole('status').textContent).toMatch(/A iniciar sessão/);
    expect(screen.queryByText('Página pública')).toBeNull();
  });
});

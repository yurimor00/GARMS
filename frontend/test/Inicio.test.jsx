// Testes da página inicial pública (SCRUM-118): conteúdo e botões do login / registo do Auth0.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Inicio } from '../src/paginas/Inicio/Inicio.jsx';

const auth0 = vi.hoisted(() => ({ estado: {} }));
vi.mock('@auth0/auth0-react', () => ({ useAuth0: () => auth0.estado }));

function abrir() {
  return render(
    <MemoryRouter>
      <Inicio />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  auth0.estado = { isLoading: false, isAuthenticated: false, loginWithRedirect: vi.fn() };
});
afterEach(cleanup);

describe('Inicio', () => {
  it('mostra a marca, o título e os 3 destaques', () => {
    abrir();
    expect(screen.getByText('GARMS')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: 'O teu guarda-roupa, sempre contigo.' })).toBeTruthy();
    const destaques = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(destaques).toEqual(['O teu guarda-roupa digital', 'Conjuntos prontos a vestir', 'O tempo do dia']);
  });

  it('«Entrar» e «Já tenho conta» abrem o login do Auth0 e voltam a «/»', () => {
    abrir();
    fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
    fireEvent.click(screen.getByRole('button', { name: 'Já tenho conta' }));
    expect(auth0.estado.loginWithRedirect).toHaveBeenCalledTimes(2);
    expect(auth0.estado.loginWithRedirect).toHaveBeenNthCalledWith(1, { appState: { returnTo: '/' } });
    expect(auth0.estado.loginWithRedirect).toHaveBeenNthCalledWith(2, { appState: { returnTo: '/' } });
  });

  it('«Criar conta» abre o Auth0 no ecrã de registo, mesmo com sessão aberta no Auth0 (screen_hint=signup, prompt=login)', () => {
    abrir();
    const botoes = screen.getAllByRole('button', { name: 'Criar conta' });
    expect(botoes).toHaveLength(2); // o do topo (só desktop) e o do destaque
    botoes.forEach((b) => fireEvent.click(b));
    for (const chamada of auth0.estado.loginWithRedirect.mock.calls) {
      expect(chamada[0]).toEqual({
        appState: { returnTo: '/' },
        authorizationParams: { screen_hint: 'signup', prompt: 'login' },
      });
    }
  });

  it('a ilustração é decorativa (escondida dos leitores de ecrã)', () => {
    const { container } = abrir();
    const imagens = container.querySelectorAll('img');
    expect(imagens.length).toBe(10);
    imagens.forEach((img) => {
      expect(img.getAttribute('alt')).toBe('');
      expect(img.closest('[aria-hidden="true"]')).not.toBeNull();
    });
  });
});

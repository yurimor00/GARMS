// Testes da app com o Auth0 simulado: sessão, navegação, rotas e estados de erro (SCRUM-110).
// Modelo para os testes das páginas: render(<MemoryRouter …><App api={criarApiFalsa({ atrasoMs: 0 })} /></MemoryRouter>).
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App.jsx';
import { criarApiFalsa } from '../src/api/falsos/index.js';

const auth0 = vi.hoisted(() => ({ estado: {} }));
vi.mock('@auth0/auth0-react', () => ({ useAuth0: () => auth0.estado }));

function sessao(extra = {}) {
  auth0.estado = {
    isLoading: false,
    isAuthenticated: true,
    error: undefined,
    user: { sub: 'auth0|1', name: 'Sara Freire', email: 'sara@exemplo.pt' },
    loginWithRedirect: vi.fn(),
    logout: vi.fn(),
    getAccessTokenSilently: vi.fn(async () => 'token'),
    ...extra,
  };
}

function abrir(caminho = '/', api = criarApiFalsa({ atrasoMs: 0 })) {
  return render(
    <MemoryRouter initialEntries={[caminho]}>
      <App api={api} />
    </MemoryRouter>,
  );
}

beforeEach(() => sessao());
afterEach(cleanup);

describe('App', () => {
  it('com sessão: mostra a navegação e o ecrã Hoje com os dados da conta', async () => {
    abrir('/');
    expect(await screen.findByRole('heading', { name: 'Olá, Sara' })).toBeTruthy();
    const navegacao = screen.getByRole('navigation', { name: 'Navegação principal' });
    const links = [...navegacao.querySelectorAll('a')].map((a) => a.textContent);
    expect(links).toEqual(['Hoje', 'Guarda-roupa', 'Conjuntos', 'Perfil']);
  });

  it('ecrã Hoje: mostra os contadores da conta', async () => {
    abrir('/');
    await screen.findByRole('heading', { name: 'Olá, Sara' });
    const textos = [...document.querySelectorAll('strong')].map((s) => s.textContent);
    expect(textos.every((t) => /^\d+$/.test(t))).toBe(true);
  });

  it('ecrã Hoje: contadores = null (Wardrobe PAPI indisponível) mostra «—» e não 0, e o resto do ecrã continua', async () => {
    const api = criarApiFalsa({ atrasoMs: 0 });
    const obter = api.conta.obter;
    api.conta.obter = async () => ({ ...(await obter()), contadores: null });
    abrir('/', api);
    expect(await screen.findByRole('heading', { name: 'Olá, Sara' })).toBeTruthy();
    const textos = [...document.querySelectorAll('strong')].map((s) => s.textContent);
    expect(textos).toEqual(['—', '—', '—']);
    expect(screen.getAllByText(/peças/).length).toBeGreaterThan(0);
  });

  it('navegar para o guarda-roupa marca o destino como ativo', async () => {
    abrir('/');
    await screen.findByRole('heading', { name: 'Olá, Sara' });
    fireEvent.click(screen.getByRole('link', { name: 'Guarda-roupa' }));
    expect(await screen.findByRole('heading', { name: 'Guarda-roupa' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Guarda-roupa' }).getAttribute('aria-current')).toBe('page');
  });

  it.each([
    ['/wardrobe', 'Guarda-roupa'],
    ['/pieces/new', 'Adicionar peça'],
    ['/pieces/42', 'Casaco impermeável'],
    ['/outfits', 'Conjuntos'],
    ['/outfits/9', 'Ida à faculdade'],
    ['/profile', 'Perfil'],
    ['/nao-existe', 'Página não encontrada'],
  ])('a rota %s abre «%s»', async (caminho, titulo) => {
    abrir(caminho);
    expect(await screen.findByRole('heading', { name: titulo })).toBeTruthy();
  });

  it('sem sessão em «/»: mostra a página inicial pública e não abre o login (SCRUM-118)', () => {
    sessao({ isAuthenticated: false });
    abrir('/');
    expect(screen.getByRole('heading', { level: 1, name: 'O teu guarda-roupa, sempre contigo.' })).toBeTruthy();
    expect(screen.queryByRole('navigation', { name: 'Navegação principal' })).toBeNull();
    expect(auth0.estado.loginWithRedirect).not.toHaveBeenCalled();
  });

  it('sem sessão: abre o login do Auth0 e volta depois à página pedida', () => {
    sessao({ isAuthenticated: false });
    abrir('/outfits?x=1');
    expect(auth0.estado.loginWithRedirect).toHaveBeenCalledWith({ appState: { returnTo: '/outfits?x=1' } });
    expect(screen.getByRole('status').textContent).toMatch(/A iniciar sessão/);
  });

  it('erro do Auth0: ecrã de erro com «Tentar de novo»', () => {
    sessao({ isAuthenticated: false, error: new Error('login_required') });
    abrir('/');
    expect(screen.getByRole('alert').textContent).toMatch(/Não foi possível iniciar sessão/);
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    expect(auth0.estado.loginWithRedirect).toHaveBeenCalled();
  });

  it('API em baixo: o ecrã Hoje mostra o estado de erro', async () => {
    abrir('/', criarApiFalsa({ atrasoMs: 0, cenario: 'erro' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Serviço temporariamente indisponível/);
  });

  it('Perfil: «Terminar sessão» faz o logout do Auth0 e volta à app', async () => {
    abrir('/profile');
    fireEvent.click(await screen.findByRole('button', { name: 'Terminar sessão' }));
    expect(auth0.estado.logout).toHaveBeenCalledWith({ logoutParams: { returnTo: window.location.origin } });
  });

  it('Perfil: se a sessão desaparece antes de o browser sair para o Auth0, não abre um login novo', async () => {
    // O SDK apaga o token antes de redirecionar: um pedido a meio deixa isAuthenticated = false
    auth0.estado.logout = vi.fn(() => {
      auth0.estado = { ...auth0.estado, isAuthenticated: false, user: undefined };
    });
    const { rerender } = abrir('/profile');
    fireEvent.click(await screen.findByRole('button', { name: 'Terminar sessão' }));
    rerender(
      <MemoryRouter initialEntries={['/profile']}>
        <App api={criarApiFalsa({ atrasoMs: 0 })} />
      </MemoryRouter>,
    );
    expect(await screen.findByRole('button', { name: 'Entrar' })).toBeTruthy();
    expect(auth0.estado.loginWithRedirect).not.toHaveBeenCalled();
  });
});

// Testes da opção «Descarregar os meus dados» (SCRUM-98, PER-07): a app aberta no Perfil, com o Auth0
// simulado e os dados falsos.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App.jsx';
import { ErroApi } from '../src/api/cliente.js';
import { criarApiFalsa } from '../src/api/falsos/index.js';

const auth0 = vi.hoisted(() => ({ estado: {} }));
vi.mock('@auth0/auth0-react', () => ({ useAuth0: () => auth0.estado }));

const cliques = [];

const lerTexto = (blob) =>
  new Promise((resolve, reject) => {
    const leitor = new FileReader();
    leitor.onload = () => resolve(leitor.result);
    leitor.onerror = () => reject(leitor.error);
    leitor.readAsText(blob);
  });

function abrir(api = criarApiFalsa({ atrasoMs: 0 })) {
  return render(
    <MemoryRouter initialEntries={['/profile']}>
      <App api={api} />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  auth0.estado = {
    isLoading: false,
    isAuthenticated: true,
    error: undefined,
    user: { sub: 'auth0|1', name: 'Sara Freire', email: 'sara@exemplo.pt' },
    loginWithRedirect: vi.fn(),
    logout: vi.fn(),
    getAccessTokenSilently: vi.fn(async () => 'token'),
  };
  cliques.length = 0;
  // O jsdom não cria links para blobs nem faz downloads: simulamos e guardamos o que seria descarregado
  URL.createObjectURL = vi.fn(() => 'blob:falso');
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () {
    cliques.push({ download: this.getAttribute('download'), href: this.getAttribute('href') });
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Perfil: Descarregar os meus dados (SCRUM-98)', () => {
  it('o Perfil tem a opção «Descarregar os meus dados»', async () => {
    abrir();
    expect(await screen.findByRole('button', { name: 'Descarregar os meus dados' })).toBeTruthy();
  });

  it('descarrega um JSON com perfil, preferências, peças, conjuntos, histórico e eventos', async () => {
    abrir();
    fireEvent.click(await screen.findByRole('button', { name: 'Descarregar os meus dados' }));
    await waitFor(() => expect(cliques).toHaveLength(1));

    expect(cliques[0]).toEqual({ download: 'digital-wardrobe-7.json', href: 'blob:falso' });
    const blob = URL.createObjectURL.mock.calls[0][0];
    expect(blob.type).toBe('application/json');

    const dados = JSON.parse(await lerTexto(blob));
    expect(Object.keys(dados).sort()).toEqual(['conjuntos', 'conta', 'eventos', 'historico', 'pecas', 'preferencias']);
    expect(dados.conta.email).toBe('sara@exemplo.pt');
    expect(dados.pecas.length).toBeGreaterThan(0);
    expect(dados.pecas.every((peca) => peca.fotoUrl)).toBe(true);
    expect(dados.conjuntos.length).toBeGreaterThan(0);
  });

  it('se a API falhar: mostra o erro e não descarrega nada', async () => {
    const api = criarApiFalsa({ atrasoMs: 0 });
    api.conta.exportar = async () => {
      throw new ErroApi(503, 'SERVICO_INDISPONIVEL', 'Serviço temporariamente indisponível.');
    };
    abrir(api);
    fireEvent.click(await screen.findByRole('button', { name: 'Descarregar os meus dados' }));
    expect(await screen.findByText('Serviço temporariamente indisponível.')).toBeTruthy();
    expect(cliques).toHaveLength(0);
  });
});
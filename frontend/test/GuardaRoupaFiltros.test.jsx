// Testes da pesquisa e dos filtros do guarda-roupa (F7, SCRUM-117): WDB-01 com q, idCategoria, estacao, corNome e
// favorita; filtros no URL (o «Voltar» desfaz o último); estado vazio próprio e painel que abre e fecha no mobile.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FornecedorApi } from '../src/api/ContextoApi.jsx';
import { ErroApi } from '../src/api/cliente.js';
import { criarApiFalsa } from '../src/api/falsos/index.js';
import { GuardaRoupa, TAMANHO_PAGINA } from '../src/paginas/GuardaRoupa/GuardaRoupa.jsx';

// A API é injetada: o Auth0 não é usado nestes testes
vi.mock('@auth0/auth0-react', () => ({ useAuth0: () => ({}) }));

const novaApi = () => criarApiFalsa({ atrasoMs: 0 });

/** Mostra o URL atual e um botão «Voltar», como o do browser. */
function Navegador() {
  const { search } = useLocation();
  const navegar = useNavigate();
  return (
    <>
      <output aria-label="URL">{search}</output>
      <button type="button" onClick={() => navegar(-1)}>
        Voltar (browser)
      </button>
    </>
  );
}

function abrir(caminho = '/wardrobe', api = novaApi()) {
  render(
    <MemoryRouter initialEntries={[caminho]}>
      <FornecedorApi api={api}>
        <GuardaRoupa />
        <Navegador />
      </FornecedorApi>
    </MemoryRouter>,
  );
  return api;
}

const url = () => screen.getByLabelText('URL').textContent;

/** Escolhe uma opção num filtro (espera que as categorias do catálogo cheguem). */
async function escolher(rotulo, valor) {
  const campo = screen.getByLabelText(rotulo);
  await waitFor(() => expect(campo.disabled).toBe(false));
  fireEvent.change(campo, { target: { value: valor } });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Pesquisa e filtros do guarda-roupa (SCRUM-117)', () => {
  it('pesquisa pelo nome (q) e guarda a pesquisa no URL', async () => {
    const api = novaApi();
    const listar = vi.spyOn(api.pecas, 'listar');
    abrir('/wardrobe', api);
    await screen.findByText('24 peças');

    fireEvent.change(screen.getByLabelText('Pesquisar peças'), { target: { value: 'casaco' } });
    fireEvent.click(screen.getByRole('button', { name: 'Pesquisar' }));

    expect(await screen.findByText('1 peça')).toBeTruthy();
    expect(listar).toHaveBeenLastCalledWith({ q: 'casaco', page: 1, size: TAMANHO_PAGINA });
    expect(url()).toBe('?q=casaco');
  });

  it('filtra por categoria e estação (opções do catálogo) e mostra o número de filtros', async () => {
    const api = novaApi();
    const listar = vi.spyOn(api.pecas, 'listar');
    abrir('/wardrobe', api);
    await screen.findByText('24 peças');

    await escolher('Categoria', '3');
    expect(await screen.findByText('5 peças')).toBeTruthy();
    await escolher('Estação', 'inverno');
    expect(await screen.findByText('3 peças')).toBeTruthy();

    expect(listar).toHaveBeenLastCalledWith({ idCategoria: 3, estacao: 'inverno', page: 1, size: TAMANHO_PAGINA });
    expect(url()).toBe('?categoria=3&estacao=inverno');
    expect(screen.getByRole('button', { name: 'Filtros (2)' })).toBeTruthy();
  });

  it('abre com os filtros que estão no URL (só favoritas)', async () => {
    const api = novaApi();
    const listar = vi.spyOn(api.pecas, 'listar');
    abrir('/wardrobe?favoritas=1', api);

    expect(await screen.findByText('2 peças')).toBeTruthy();
    expect(screen.getByLabelText('Só favoritas').checked).toBe(true);
    expect(listar).toHaveBeenLastCalledWith({ favorita: true, page: 1, size: TAMANHO_PAGINA });
  });

  it('ignora valores inválidos no URL', async () => {
    const api = novaApi();
    const listar = vi.spyOn(api.pecas, 'listar');
    abrir('/wardrobe?categoria=abc&estacao=neve', api);

    expect(await screen.findByText('24 peças')).toBeTruthy();
    expect(listar).toHaveBeenLastCalledWith({ page: 1, size: TAMANHO_PAGINA });
  });

  it('o «Voltar» do browser desfaz o último filtro', async () => {
    abrir();
    await screen.findByText('24 peças');
    await escolher('Categoria', '3');
    expect(await screen.findByText('5 peças')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Voltar (browser)' }));
    expect(await screen.findByText('24 peças')).toBeTruthy();
    expect(screen.getByLabelText('Categoria').value).toBe('');
    expect(url()).toBe('');
  });

  it('sem resultados: «Nenhuma peça com estes filtros» e «Limpar filtros» volta a mostrar tudo', async () => {
    abrir('/wardrobe?q=xyz');
    expect(await screen.findByRole('heading', { name: 'Nenhuma peça com estes filtros' })).toBeTruthy();
    expect(screen.getByLabelText('Pesquisar peças').value).toBe('xyz');

    fireEvent.click(screen.getAllByRole('button', { name: 'Limpar filtros' })[0]);
    expect(await screen.findByText('24 peças')).toBeTruthy();
    expect(screen.getByLabelText('Pesquisar peças').value).toBe('');
    expect(url()).toBe('');
  });

  it('mobile: o botão «Filtros» abre e fecha o painel', async () => {
    abrir();
    const botao = await screen.findByRole('button', { name: 'Filtros' });
    expect(botao.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(botao);
    expect(botao.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(botao);
    expect(botao.getAttribute('aria-expanded')).toBe('false');
  });

  it('erro com filtros: mostra o erro e deixa os filtros à vista para os mudar', async () => {
    const api = novaApi();
    const original = api.pecas.listar;
    api.pecas.listar = (filtros) =>
      filtros.idCategoria
        ? Promise.reject(new ErroApi(503, 'SERVICO_INDISPONIVEL', 'Serviço temporariamente indisponível.'))
        : original(filtros);
    abrir('/wardrobe?categoria=3', api);

    const alerta = await screen.findByRole('alert');
    expect(alerta.textContent).toContain('Serviço temporariamente indisponível.');
    expect(within(alerta).getByRole('button', { name: 'Tentar de novo' })).toBeTruthy();
    expect(screen.getByLabelText('Categoria')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Limpar filtros' })).toBeTruthy();
  });
});
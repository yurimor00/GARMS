// Testes do guarda-roupa (F1, SCRUM-111): grelha, «Carregar mais» (WDB-01 com page/size), estado vazio e erros.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FornecedorApi } from '../src/api/ContextoApi.jsx';
import { ErroApi } from '../src/api/cliente.js';
import { criarApiFalsa } from '../src/api/falsos/index.js';
import { CartaoPeca } from '../src/paginas/GuardaRoupa/CartaoPeca.jsx';
import { GuardaRoupa, TAMANHO_PAGINA } from '../src/paginas/GuardaRoupa/GuardaRoupa.jsx';

// A API é injetada: o Auth0 não é usado nestes testes
vi.mock('@auth0/auth0-react', () => ({ useAuth0: () => ({}) }));

const novaApi = (opcoes = {}) => criarApiFalsa({ atrasoMs: 0, ...opcoes });

function abrir(api = novaApi()) {
  return render(
    <MemoryRouter>
      <FornecedorApi api={api}>
        <GuardaRoupa />
      </FornecedorApi>
    </MemoryRouter>,
  );
}

/** Cartões da grelha (um por peça). */
async function cartoes() {
  const grelha = await screen.findByRole('list');
  return within(grelha).getAllByRole('link');
}

afterEach(cleanup);

describe('Guarda-roupa (SCRUM-111)', () => {
  it('WDB-01: mostra a primeira página com o total e cada cartão leva ao detalhe da peça', async () => {
    abrir();
    expect(await screen.findByRole('heading', { name: 'Guarda-roupa' })).toBeTruthy();
    expect(screen.getByText('24 peças')).toBeTruthy();

    const links = await cartoes();
    expect(links).toHaveLength(TAMANHO_PAGINA);
    const casaco = links.find((l) => l.textContent.includes('Casaco impermeável'));
    expect(casaco.getAttribute('href')).toBe('/pieces/42');
    expect(casaco.textContent).toContain('Casacos · Outono, Inverno');
  });

  it('WDB-01: pede as páginas com page e size, e «Carregar mais» junta a seguinte à lista', async () => {
    const api = novaApi();
    const listar = vi.spyOn(api.pecas, 'listar');
    abrir(api);

    await cartoes();
    expect(screen.getByText('A mostrar 12 de 24 peças')).toBeTruthy();
    expect(listar).toHaveBeenLastCalledWith({ page: 1, size: TAMANHO_PAGINA });

    fireEvent.click(screen.getByRole('button', { name: 'Carregar mais' }));
    expect(await screen.findByText('Chinos')).toBeTruthy();
    expect(listar).toHaveBeenLastCalledWith({ page: 2, size: TAMANHO_PAGINA });
    expect(await cartoes()).toHaveLength(24);
    // Com todas as peças já na grelha, o rodapé desaparece
    expect(screen.queryByRole('button', { name: 'Carregar mais' })).toBeNull();
    expect(screen.queryByText(/A mostrar/)).toBeNull();
  });

  it('com as quatro estações, o cartão diz «Todo o ano»', async () => {
    abrir();
    await cartoes();
    fireEvent.click(screen.getByRole('button', { name: 'Carregar mais' }));
    const chinos = (await screen.findByText('Chinos')).closest('a');
    expect(chinos.textContent).toContain('Partes de baixo · Todo o ano');
  });

  it('sem peças: estado vazio com o botão para adicionar a primeira, sem o botão redondo', async () => {
    abrir(novaApi({ cenario: 'vazio' }));
    expect(await screen.findByRole('heading', { name: 'Ainda não tens peças' })).toBeTruthy();
    expect(screen.getByText('0 peças')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Adicionar a primeira peça' }).getAttribute('href')).toBe('/pieces/new');
    // Só fica o «Adicionar peça» do cabeçalho (desktop); o «+» do mobile não aparece
    expect(screen.getAllByRole('link', { name: 'Adicionar peça' })).toHaveLength(1);
    expect(screen.queryByRole('list')).toBeNull();
  });

  it('erro na primeira página: ecrã de erro com «Tentar de novo»', async () => {
    abrir(novaApi({ cenario: 'erro' }));
    const alerta = await screen.findByRole('alert');
    expect(alerta.textContent).toContain('Serviço temporariamente indisponível.');
    expect(within(alerta).getByRole('button', { name: 'Tentar de novo' })).toBeTruthy();
  });

  it('erro no «Carregar mais»: mantém as peças, mostra o erro e «Tentar de novo» volta a pedir', async () => {
    const api = novaApi();
    const original = api.pecas.listar;
    let falhou = false;
    api.pecas.listar = vi.fn((filtros) => {
      if (filtros.page === 2 && !falhou) {
        falhou = true;
        return Promise.reject(new ErroApi(503, 'SERVICO_INDISPONIVEL', 'Serviço temporariamente indisponível.'));
      }
      return original(filtros);
    });
    abrir(api);

    await cartoes();
    fireEvent.click(screen.getByRole('button', { name: 'Carregar mais' }));
    const alerta = await screen.findByRole('alert');
    expect(alerta.textContent).toContain('Serviço temporariamente indisponível.');
    expect(await cartoes()).toHaveLength(TAMANHO_PAGINA);
    expect(screen.getByText('A mostrar 12 de 24 peças')).toBeTruthy();

    fireEvent.click(within(alerta).getByRole('button', { name: 'Tentar de novo' }));
    expect(await screen.findByText('Chinos')).toBeTruthy();
    expect(await cartoes()).toHaveLength(24);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('CartaoPeca', () => {
  const peca = {
    idPeca: 7,
    nome: 'Gorro',
    categoria: { idCategoria: 1, nome: 'Partes de cima' },
    estacao: ['inverno', 'outono'],
    corNome: 'vermelho',
    corCodigo: '#B91C1C',
    favorita: false,
  };
  const desenhar = (extra) =>
    render(
      <MemoryRouter>
        <CartaoPeca peca={{ ...peca, ...extra }} />
      </MemoryRouter>,
    );

  it('com miniatura: imagem lazy com tamanho fixo (NFR-03); estações pela ordem do ano', () => {
    const { container } = desenhar({ miniaturaUrl: 'https://exemplo/thumb_7.webp' });
    const imagem = container.querySelector('img');
    expect(imagem.getAttribute('loading')).toBe('lazy');
    expect(imagem.getAttribute('width')).toBe('200');
    expect(screen.getByRole('link').textContent).toContain('Partes de cima · Outono, Inverno');
  });

  it('sem miniatura (miniaturaUrl = null): fica o quadrado com a cor da peça', () => {
    const { container } = desenhar({ miniaturaUrl: null });
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('a > span').style.backgroundColor).toBe('rgb(185, 28, 28)');
  });
});

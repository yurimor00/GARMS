// Testes dos conjuntos (OTF-01 a OTF-06): listar/filtrar favoritos, criar, ver detalhe,
// alternar favorito, editar só os campos alterados (com 422 da API) e eliminar com confirmação.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FornecedorApi } from '../src/api/ContextoApi.jsx';
import { ErroApi } from '../src/api/cliente.js';
import { criarApiFalsa } from '../src/api/falsos/index.js';
import { Conjuntos } from '../src/paginas/Conjuntos/Conjuntos.jsx';

vi.mock('@auth0/auth0-react', () => ({ useAuth0: () => ({}) }));

const novaApi = () => criarApiFalsa({ atrasoMs: 0 });

function abrir(rotaInicial = '/outfits', api = novaApi()) {
  return render(
    <MemoryRouter initialEntries={[rotaInicial]}>
      <FornecedorApi api={api}>
        <Routes>
          <Route path="/outfits/*" element={<Conjuntos />} />
        </Routes>
      </FornecedorApi>
    </MemoryRouter>,
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Conjuntos (OTF-01 a OTF-06)', () => {
  it('OTF-01: lista os conjuntos e filtra por favoritos', async () => {
    const api = novaApi();
    const conjuntos = await api.conjuntos.listar({ page: 1, size: 24 });
    const primeiro = conjuntos.items?.[0];

    abrir('/outfits', api);

    if (primeiro) {
      expect(await screen.findByText(primeiro.nome)).toBeTruthy();
    } else {
      expect(await screen.findByText(/conjuntos/i)).toBeTruthy();
    }

    fireEvent.click(screen.getByRole('button', { name: 'Favoritos' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Favoritos' }).getAttribute('aria-pressed')).toBe('true');
    });
  });

  it('OTF-03: valida campos obrigatórios e cria um novo conjunto', async () => {
    const api = novaApi();
    const criarSpy = vi.spyOn(api.conjuntos, 'criar');

    abrir('/outfits/new', api);

    const inputNome = await screen.findByLabelText('Nome do conjunto');
    fireEvent.click(screen.getAllByRole('button', { name: 'Guardar conjunto' })[0]);
    expect(await screen.findByText('Indica um nome para o conjunto.')).toBeTruthy();
    expect(screen.getByText('Seleciona pelo menos 2 peças para criar um conjunto.')).toBeTruthy();
    expect(criarSpy).not.toHaveBeenCalled();

    fireEvent.change(inputNome, { target: { value: 'Conjunto de teste' } });
    const botoesPecas = screen
      .getAllByRole('button', { pressed: false })
      .filter((btn) => btn.className.includes('cartaoPeca'));
    expect(botoesPecas.length).toBeGreaterThanOrEqual(2);
    fireEvent.click(botoesPecas[0]);
    fireEvent.click(botoesPecas[1]);

    fireEvent.click(screen.getAllByRole('button', { name: 'Guardar conjunto' })[0]);

    await waitFor(() => expect(criarSpy).toHaveBeenCalledTimes(1));
    expect(criarSpy.mock.calls[0][0]).toMatchObject({
      nome: 'Conjunto de teste',
    });
    expect(criarSpy.mock.calls[0][0].pecas.length).toBeGreaterThanOrEqual(2);
  });

  it('OTF-02 e OTF-06: mostra detalhe do conjunto e alterna favorito', async () => {
    const api = novaApi();
    const lista = await api.conjuntos.listar({ page: 1, size: 24 });
    const alvo = lista.items?.[0];
    if (!alvo) return;

    abrir(`/outfits/${alvo.idConjunto}`, api);
    expect(await screen.findByRole('heading', { level: 1, name: alvo.nome })).toBeTruthy();

    const botaoFav = screen.getByRole('button', {
      name: alvo.conjuntoFavorito ? 'Remover dos favoritos' : 'Marcar como favorita',
    });
    fireEvent.click(botaoFav);

    await waitFor(async () => {
      const atualizado = await api.conjuntos.obter(alvo.idConjunto);
      expect(atualizado.conjuntoFavorito).toBe(!alvo.conjuntoFavorito);
    });
  });

  it('OTF-04: edita o conjunto enviando apenas os campos alterados e trata erro 422', async () => {
    const api = novaApi();
    const lista = await api.conjuntos.listar({ page: 1, size: 24 });
    const alvo = lista.items?.[0];
    if (!alvo) return;

    const alterarSpy = vi.spyOn(api.conjuntos, 'alterar');
    abrir(`/outfits/${alvo.idConjunto}/edit`, api);

    const inputNome = await screen.findByLabelText('Nome do conjunto');
    fireEvent.change(inputNome, { target: { value: 'Nome editado' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Guardar alterações' })[0]);

    await waitFor(() => expect(alterarSpy).toHaveBeenCalledWith(alvo.idConjunto, { nome: 'Nome editado' }));

    alterarSpy.mockRejectedValueOnce(
      new ErroApi(422, 'VALIDACAO', 'Há campos inválidos.', [{ campo: 'nome', erro: 'nome inválido na API' }]),
    );

    abrir(`/outfits/${alvo.idConjunto}/edit`, api);
    fireEvent.change(await screen.findByLabelText('Nome do conjunto'), { target: { value: 'Outro nome' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Guardar alterações' })[0]);
    expect(await screen.findByText('nome inválido na API')).toBeTruthy();
  });

  it('OTF-05: permite cancelar ou confirmar a eliminação do conjunto', async () => {
    const api = novaApi();
    const lista = await api.conjuntos.listar({ page: 1, size: 24 });
    const alvo = lista.items?.[0];
    if (!alvo) return;

    const eliminarSpy = vi.spyOn(api.conjuntos, 'eliminar');
    abrir(`/outfits/${alvo.idConjunto}`, api);

    fireEvent.click(await screen.findByRole('button', { name: 'Eliminar' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(eliminarSpy).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Eliminar' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar eliminação' }));

    await waitFor(() => expect(eliminarSpy).toHaveBeenCalledWith(alvo.idConjunto));
    await expect(api.conjuntos.obter(alvo.idConjunto)).rejects.toMatchObject({ estado: 404 });
  });
});
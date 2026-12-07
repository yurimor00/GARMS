// Testes do detalhe da peça (F2, SCRUM-112): ver (WDB-03), favorita (WDB-05), editar só os campos alterados
// (WDB-04, com os erros 422 junto dos campos), eliminar com confirmação (WDB-06) e os estados de erro (404, 503).
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FornecedorApi } from '../src/api/ContextoApi.jsx';
import { ErroApi } from '../src/api/cliente.js';
import { criarApiFalsa } from '../src/api/falsos/index.js';
import { Peca } from '../src/paginas/Peca/Peca.jsx';

// A API é injetada: o Auth0 não é usado nestes testes
vi.mock('@auth0/auth0-react', () => ({ useAuth0: () => ({}) }));

const novaApi = () => criarApiFalsa({ atrasoMs: 0 });

function abrir(idPeca = 42, api = novaApi()) {
  return render(
    <MemoryRouter initialEntries={[`/pieces/${idPeca}`]}>
      <FornecedorApi api={api}>
        <Routes>
          <Route path="/pieces/:idPeca" element={<Peca />} />
          <Route path="/wardrobe" element={<h1>Guarda-roupa (teste)</h1>} />
        </Routes>
      </FornecedorApi>
    </MemoryRouter>,
  );
}

/** Abre a peça 42 e entra no modo de edição. */
async function editar(api) {
  abrir(42, api);
  fireEvent.click(await screen.findByRole('button', { name: 'Editar' }));
  return screen.findByLabelText('Nome');
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Detalhe da peça (SCRUM-112)', () => {
  it('WDB-03: mostra os dados da peça e as vezes que foi usada', async () => {
    abrir(42);
    expect(await screen.findByRole('heading', { level: 1, name: 'Casaco impermeável' })).toBeTruthy();
    expect(screen.getByAltText('Fotografia de Casaco impermeável')).toBeTruthy();
    expect(screen.getByText('Azul-marinho')).toBeTruthy();
    expect(screen.getByText('Outono, Inverno')).toBeTruthy();
    expect(screen.getByText('Fresco, Impermeável, Corta-vento')).toBeTruthy();
    expect(screen.getByText('5 vezes')).toBeTruthy();
  });

  it('WDB-05: marca como favorita (BotaoFavorito)', async () => {
    const api = novaApi();
    abrir(43, api); // «Camisola de lã» não é favorita
    fireEvent.click(await screen.findByRole('button', { name: 'Marcar como favorita' }));
    await waitFor(async () => expect((await api.pecas.obter(43)).favorita).toBe(true));
    expect(screen.getByRole('button', { name: 'Remover dos favoritos' })).toBeTruthy();
  });

  it('WDB-04: guarda só os campos alterados e mostra a peça atualizada', async () => {
    const api = novaApi();
    const alterar = vi.spyOn(api.pecas, 'alterar');
    fireEvent.change(await editar(api), { target: { value: 'Casaco de chuva' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar alterações' }));

    expect(await screen.findByRole('heading', { level: 1, name: 'Casaco de chuva' })).toBeTruthy();
    expect(alterar).toHaveBeenCalledWith(42, { nome: 'Casaco de chuva' });
    expect(screen.getByRole('button', { name: 'Editar' })).toBeTruthy();
  });

  it('editar sem mudar nada não faz pedido', async () => {
    const api = novaApi();
    const alterar = vi.spyOn(api.pecas, 'alterar');
    await editar(api);
    fireEvent.click(screen.getByRole('button', { name: 'Guardar alterações' }));
    expect(await screen.findByRole('button', { name: 'Editar' })).toBeTruthy();
    expect(alterar).not.toHaveBeenCalled();
  });

  it('editar: valida antes de enviar e mostra o erro 422 da API junto do campo', async () => {
    const api = novaApi();
    api.pecas.alterar = async () => {
      throw new ErroApi(422, 'VALIDACAO', 'Há campos inválidos.', [{ campo: 'corCodigo', erro: 'cor inválida' }]);
    };
    const nome = await editar(api);

    fireEvent.change(nome, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar alterações' }));
    expect(screen.getByText('Escreve o nome da peça.')).toBeTruthy();

    fireEvent.change(nome, { target: { value: 'Casaco de chuva' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar alterações' }));
    expect(await screen.findByText('cor inválida')).toBeTruthy(); // corCodigo aparece no campo «Cor»
    expect(screen.getByLabelText('Nome')).toBeTruthy(); // continua no formulário
  });

  it('WDB-06: eliminar pede confirmação, elimina e volta ao guarda-roupa', async () => {
    const api = novaApi();
    abrir(42, api);
    fireEvent.click(await screen.findByRole('button', { name: 'Eliminar' }));
    expect(screen.getByRole('alertdialog', { name: 'Eliminar esta peça?' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Eliminar peça' }));
    expect(await screen.findByRole('heading', { name: 'Guarda-roupa (teste)' })).toBeTruthy();
    await expect(api.pecas.obter(42)).rejects.toMatchObject({ estado: 404 });
  });

  it('«Cancelar» na confirmação não elimina', async () => {
    const api = novaApi();
    const eliminar = vi.spyOn(api.pecas, 'eliminar');
    abrir(42, api);
    fireEvent.click(await screen.findByRole('button', { name: 'Eliminar' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(eliminar).not.toHaveBeenCalled();
  });

  it('404: uma peça que não existe mostra «Não encontrado» e deixa voltar ao guarda-roupa', async () => {
    abrir(999);
    expect(await screen.findByRole('heading', { name: 'Não encontrado' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Voltar ao guarda-roupa' }).getAttribute('href')).toBe('/wardrobe');
  });

  it('erro da API: mostra o erro com «Tentar de novo»', async () => {
    const api = novaApi();
    api.pecas.obter = async () => {
      throw new ErroApi(503, 'SERVICO_INDISPONIVEL', 'Serviço temporariamente indisponível.');
    };
    abrir(42, api);
    expect(await screen.findByText('Serviço temporariamente indisponível.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Tentar de novo' })).toBeTruthy();
  });
});
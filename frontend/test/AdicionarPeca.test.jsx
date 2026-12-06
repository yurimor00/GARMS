// Testes de «Adicionar peça» (F3, SCRUM-113): os 3 passos (NFR-02 / SCRUM-46: no máximo 4), a validação da foto
// (tipo e 5 MB), os erros 422 junto dos campos e os estados de carregamento, vazio e erro do catálogo.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FornecedorApi } from '../src/api/ContextoApi.jsx';
import { ErroApi } from '../src/api/cliente.js';
import { criarApiFalsa } from '../src/api/falsos/index.js';
import { AdicionarPeca, MAX_FOTO, TOTAL_PASSOS } from '../src/paginas/AdicionarPeca/AdicionarPeca.jsx';

// A API é injetada: o Auth0 não é usado nestes testes
vi.mock('@auth0/auth0-react', () => ({ useAuth0: () => ({}) }));

const novaApi = () => criarApiFalsa({ atrasoMs: 0 });
const imagem = (tipo = 'image/png') => new File(['x'], 'casaco.png', { type: tipo });

function abrir(api = novaApi()) {
  return render(
    <MemoryRouter>
      <FornecedorApi api={api}>
        <AdicionarPeca />
      </FornecedorApi>
    </MemoryRouter>,
  );
}

/** Passo 1: escolhe a imagem (galeria) e espera que fique carregada. */
async function escolherImagem(ficheiro = imagem()) {
  fireEvent.change(await screen.findByLabelText('Escolher da galeria'), { target: { files: [ficheiro] } });
}

/** Passos 1 e 2 preenchidos: fica no passo 3. */
async function irParaPasso3() {
  await escolherImagem();
  expect(await screen.findByAltText('Fotografia da peça')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Continuar' }));

  fireEvent.change(screen.getByLabelText('Nome'), { target: { value: 'Casaco de chuva' } });
  fireEvent.change(screen.getByLabelText('Categoria'), { target: { value: '3' } });
  fireEvent.click(screen.getByLabelText('Azul-marinho'));
  fireEvent.click(screen.getByLabelText('Inverno'));
  fireEvent.click(screen.getByRole('button', { name: 'Continuar' }));
  expect(screen.getByText(`Passo 3 de ${TOTAL_PASSOS} · Tempo e guardar`)).toBeTruthy();
}

afterEach(cleanup);

describe('Adicionar peça (SCRUM-113)', () => {
  it('NFR-02 (SCRUM-46): o registo tem no máximo 4 passos', async () => {
    abrir();
    expect(TOTAL_PASSOS).toBeLessThanOrEqual(4);
    expect(await screen.findByText(`Passo 1 de ${TOTAL_PASSOS} · Fotografia`)).toBeTruthy();
  });

  it('passo 1: só continua depois de carregar a fotografia', async () => {
    abrir();
    expect((await screen.findByRole('button', { name: 'Continuar' })).disabled).toBe(true);
    await escolherImagem();
    expect(await screen.findByAltText('Fotografia da peça')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Continuar' }).disabled).toBe(false);
  });

  it('passo 1: recusa tipos que não são JPEG, PNG ou WebP, sem enviar nada', async () => {
    const api = novaApi();
    const carregar = vi.spyOn(api.fotos, 'carregar');
    abrir(api);
    await escolherImagem(imagem('image/gif'));
    expect(await screen.findByText('Só são aceites imagens JPEG, PNG ou WebP.')).toBeTruthy();
    expect(carregar).not.toHaveBeenCalled();
  });

  it('passo 1: recusa imagens com mais de 5 MB, sem enviar nada', async () => {
    const api = novaApi();
    const carregar = vi.spyOn(api.fotos, 'carregar');
    abrir(api);
    const grande = imagem();
    Object.defineProperty(grande, 'size', { value: MAX_FOTO + 1 });
    await escolherImagem(grande);
    expect(await screen.findByText('A imagem tem mais de 5 MB.')).toBeTruthy();
    expect(carregar).not.toHaveBeenCalled();
  });

  it('passo 1: mostra o erro 413/415 da API', async () => {
    const api = novaApi();
    api.fotos.carregar = async () => {
      throw new ErroApi(415, 'TIPO_NAO_SUPORTADO', 'Só são aceites imagens JPEG, PNG ou WebP.');
    };
    abrir(api);
    await escolherImagem();
    expect(await screen.findByText('Só são aceites imagens JPEG, PNG ou WebP.')).toBeTruthy();
  });

  it('passo 2: mostra os erros junto dos campos e não avança', async () => {
    abrir();
    await escolherImagem();
    await screen.findByAltText('Fotografia da peça');
    fireEvent.click(screen.getByRole('button', { name: 'Continuar' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continuar' }));

    expect(screen.getByText('Escreve o nome da peça.')).toBeTruthy();
    expect(screen.getByText('Escolhe a categoria.')).toBeTruthy();
    expect(screen.getByText('Escolhe a cor.')).toBeTruthy();
    expect(screen.getByText('Escolhe pelo menos uma estação.')).toBeTruthy();
    expect(screen.getByText(`Passo 2 de ${TOTAL_PASSOS} · Detalhes`)).toBeTruthy();
  });

  it('passo 3: guarda a peça (ADD-02) e deixa abrir a peça ou voltar ao guarda-roupa', async () => {
    const api = novaApi();
    abrir(api);
    await irParaPasso3();
    fireEvent.click(screen.getByLabelText('Impermeável'));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar peça' }));

    expect(await screen.findByRole('heading', { name: 'Peça guardada' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Ver a peça' }).getAttribute('href')).toMatch(/^\/pieces\/\d+$/);
    expect(screen.getByRole('link', { name: 'Voltar ao guarda-roupa' }).getAttribute('href')).toBe('/wardrobe');

    // A peça ficou nos dados, com os valores escolhidos
    const { items } = await api.pecas.listar({ q: 'Casaco de chuva' });
    expect(items).toHaveLength(1);
    const criada = await api.pecas.obter(items[0].idPeca);
    expect(criada).toMatchObject({ categoria: { idCategoria: 3 }, corNome: 'azul-marinho', estacao: ['inverno'] });
    expect(criada.etiquetasMeteo.map((e) => e.codigo)).toEqual(['impermeavel']);
  });

  it('passo 3: um 422 da API volta ao passo 2 com o erro junto do campo', async () => {
    const api = novaApi();
    api.pecas.criar = async () => {
      throw new ErroApi(422, 'VALIDACAO', 'Há campos inválidos.', [{ campo: 'nome', erro: 'máximo 45 caracteres' }]);
    };
    abrir(api);
    await irParaPasso3();
    fireEvent.click(screen.getByRole('button', { name: 'Guardar peça' }));

    expect(await screen.findByText('máximo 45 caracteres')).toBeTruthy();
    expect(screen.getByText(`Passo 2 de ${TOTAL_PASSOS} · Detalhes`)).toBeTruthy();
  });

  it('catálogo a falhar: mostra o erro com «Tentar de novo»', async () => {
    const api = novaApi();
    api.catalogo.obter = async () => {
      throw new ErroApi(503, 'SERVICO_INDISPONIVEL', 'Serviço temporariamente indisponível.');
    };
    abrir(api);
    expect(await screen.findByText('Serviço temporariamente indisponível.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Tentar de novo' })).toBeTruthy();
  });

  it('catálogo sem categorias: mostra o estado vazio', async () => {
    const api = novaApi();
    api.catalogo.obter = async () => ({ categorias: [], estacoes: [], estilos: [], etiquetasMeteo: [] });
    abrir(api);
    expect(await screen.findByRole('heading', { name: 'Ainda não há categorias' })).toBeTruthy();
  });
});
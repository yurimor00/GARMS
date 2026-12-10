// Testes das páginas dos conjuntos (F4, SCRUM-114): listar com filtro de favoritos (OTF-01), criar (OTF-03),
// ver (OTF-02), editar (OTF-04), eliminar com confirmação (OTF-05), favorito (OTF-06) e estados vazio/erro.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FornecedorApi } from '../src/api/ContextoApi.jsx';
import { criarApiFalsa } from '../src/api/falsos/index.js';
import { Conjuntos } from '../src/paginas/Conjuntos/Conjuntos.jsx';
import { dataDeHoje, dataLegivel, diaDaSemana, semanaDe, somarDias } from '../src/paginas/Conjuntos/datas.js';

// A API é injetada: o Auth0 não é usado nestes testes
vi.mock('@auth0/auth0-react', () => ({ useAuth0: () => ({}) }));

const novaApi = (opcoes = {}) => criarApiFalsa({ atrasoMs: 0, ...opcoes });

function abrir(caminho = '/outfits', api = novaApi()) {
  render(
    <MemoryRouter initialEntries={[caminho]}>
      <FornecedorApi api={api}>
        <Routes>
          <Route path="/outfits/*" element={<Conjuntos />} />
          <Route path="/pieces/:idPeca" element={<h1>Peça (teste)</h1>} />
        </Routes>
      </FornecedorApi>
    </MemoryRouter>,
  );
  return api;
}

/** Peça na secção «Selecionar peças» (o nome do botão é o alt da imagem). */
function peca(nome) {
  const regiao = screen.getByRole('region', { name: 'Selecionar peças' });
  return within(regiao).getByRole('button', { name: nome });
}

afterEach(cleanup);

describe('Lista de conjuntos (OTF-01)', () => {
  it('mostra os conjuntos com o número de peças e o estilo', async () => {
    abrir();
    expect(await screen.findByRole('heading', { level: 2, name: 'Ida à faculdade' })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: 'Dia de chuva' })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: 'Verão na praia' })).toBeTruthy();
    expect(screen.getAllByText('3 peças · casual')).toHaveLength(2);
    expect(screen.getByRole('link', { name: 'Novo conjunto' }).getAttribute('href')).toBe('/outfits/new');
  });

  it('o filtro «Favoritos» mostra só os conjuntos favoritos', async () => {
    abrir();
    await screen.findByRole('heading', { level: 2, name: 'Dia de chuva' });

    fireEvent.click(screen.getByRole('button', { name: 'Favoritos' }));

    await waitFor(() => expect(screen.queryByRole('heading', { level: 2, name: 'Dia de chuva' })).toBeNull());
    expect(screen.getByRole('heading', { level: 2, name: 'Ida à faculdade' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Favoritos' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('OTF-06: marca um conjunto como favorito', async () => {
    const api = abrir();
    await screen.findByRole('heading', { level: 2, name: 'Dia de chuva' });

    // Ordem: 9 (já favorito), 10, 11 → o primeiro «Marcar como favorito» é o conjunto 10
    fireEvent.click(screen.getAllByRole('button', { name: 'Marcar como favorito' })[0]);

    await waitFor(async () => expect((await api.conjuntos.obter(10)).conjuntoFavorito).toBe(true));
  });

  it('sem conjuntos: mostra o estado vazio com a ação «Novo conjunto»', async () => {
    abrir('/outfits', novaApi({ cenario: 'vazio' }));
    expect(await screen.findByRole('heading', { name: 'Ainda não tens conjuntos' })).toBeTruthy();
    expect(screen.getAllByRole('link', { name: 'Novo conjunto' })).toHaveLength(2);
  });

  it('se a API falhar: mostra o erro', async () => {
    abrir('/outfits', novaApi({ cenario: 'erro' }));
    expect(await screen.findByRole('heading', { name: 'Algo correu mal' })).toBeTruthy();
  });
});

describe('Criar conjunto (OTF-03)', () => {
  it('cria um conjunto com 2 peças e volta à lista', async () => {
    const api = abrir('/outfits/new');
    expect(await screen.findByRole('heading', { level: 1, name: 'Novo conjunto' })).toBeTruthy();

    fireEvent.click(peca('Casaco impermeável'));
    fireEvent.click(peca('Calças de ganga'));
    fireEvent.change(screen.getByLabelText('Nome do conjunto'), { target: { value: 'Teste de conjunto' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Guardar conjunto' })[0]);

    expect(await screen.findByRole('heading', { level: 2, name: 'Teste de conjunto' })).toBeTruthy();
    const { items } = await api.conjuntos.listar();
    const criado = items.find((c) => c.nome === 'Teste de conjunto');
    expect(criado.pecas.map((p) => p.idPeca).sort()).toEqual([42, 45]);
  });

  it('com uma só peça: mostra o erro e não cria', async () => {
    const api = abrir('/outfits/new');
    await screen.findByRole('heading', { level: 1, name: 'Novo conjunto' });

    fireEvent.click(peca('Casaco impermeável'));
    fireEvent.change(screen.getByLabelText('Nome do conjunto'), { target: { value: 'Só uma' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Guardar conjunto' })[0]);

    expect(await screen.findByText('Seleciona pelo menos 2 peças para criar um conjunto.')).toBeTruthy();
    expect((await api.conjuntos.listar()).total).toBe(3);
  });

  it('sem nome: mostra o erro do campo', async () => {
    abrir('/outfits/new');
    await screen.findByRole('heading', { level: 1, name: 'Novo conjunto' });

    fireEvent.click(peca('Casaco impermeável'));
    fireEvent.click(peca('Calças de ganga'));
    fireEvent.click(screen.getAllByRole('button', { name: 'Guardar conjunto' })[0]);

    expect(await screen.findByText('Indica um nome para o conjunto.')).toBeTruthy();
  });
});

describe('Detalhe do conjunto (OTF-02, OTF-05, OTF-06)', () => {
  it('mostra o nome, o resumo e as peças, com ligação para editar', async () => {
    abrir('/outfits/9');
    expect(await screen.findByRole('heading', { level: 1, name: 'Ida à faculdade' })).toBeTruthy();
    expect(screen.getByText('3 peças · casual · 3 usos')).toBeTruthy();
    expect(screen.getAllByRole('link', { name: 'Ver peça' })).toHaveLength(3);
    expect(screen.getByRole('link', { name: 'Editar' }).getAttribute('href')).toBe('/outfits/9/edit');
    expect(screen.getByRole('button', { name: 'Remover dos favoritos' })).toBeTruthy();
  });

  it('OTF-02: mostra o nome de cada peça em vez do número', async () => {
    abrir('/outfits/9');
    expect(await screen.findByText('Camisola de lã')).toBeTruthy();
    expect(screen.getByText('Calças de ganga')).toBeTruthy();
    expect(screen.getByText('Sapatilhas')).toBeTruthy();
    expect(screen.queryByText(/Peça #/)).toBeNull();
  });

  it('OTF-06: marca como favorito', async () => {
    const api = abrir('/outfits/10');
    fireEvent.click(await screen.findByRole('button', { name: 'Marcar como favorito' }));
    await waitFor(async () => expect((await api.conjuntos.obter(10)).conjuntoFavorito).toBe(true));
    expect(screen.getByRole('button', { name: 'Remover dos favoritos' })).toBeTruthy();
  });

  it('OTF-05: cancelar a eliminação não apaga o conjunto', async () => {
    const api = abrir('/outfits/9');
    fireEvent.click(await screen.findByRole('button', { name: 'Eliminar' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));

    expect(screen.queryByRole('region', { name: 'Confirmar eliminação' })).toBeNull();
    expect((await api.conjuntos.obter(9)).nome).toBe('Ida à faculdade');
  });

  it('OTF-05: elimina depois de confirmar e volta à lista', async () => {
    const api = abrir('/outfits/9');
    fireEvent.click(await screen.findByRole('button', { name: 'Eliminar' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar eliminação' }));

    expect(await screen.findByRole('heading', { level: 2, name: 'Dia de chuva' })).toBeTruthy();
    expect(screen.queryByRole('heading', { level: 2, name: 'Ida à faculdade' })).toBeNull();
    expect((await api.conjuntos.listar()).total).toBe(2);
  });

  it('conjunto que não existe: mostra «Não encontrado»', async () => {
    abrir('/outfits/999');
    expect(await screen.findByRole('heading', { name: 'Não encontrado' })).toBeTruthy();
  });
});

describe('Editar conjunto (OTF-04)', () => {
  it('muda o nome e volta ao detalhe atualizado', async () => {
    const api = abrir('/outfits/10/edit');
    const campoNome = await screen.findByLabelText('Nome do conjunto');
    expect(campoNome.value).toBe('Dia de chuva');

    fireEvent.change(campoNome, { target: { value: 'Dia de tempestade' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Guardar alterações' })[0]);

    expect(await screen.findByRole('heading', { level: 1, name: 'Dia de tempestade' })).toBeTruthy();
    expect((await api.conjuntos.obter(10)).nome).toBe('Dia de tempestade');
  });
});


describe('Registar uso na lista de conjuntos (HIS-01)', () => {
  /** Abre o formulário «Registar uso» do conjunto «Dia de chuva» (idConjunto 10). */
  async function abrirRegisto(api) {
    abrir('/outfits', api);
    await screen.findByRole('heading', { level: 2, name: 'Dia de chuva' });
    fireEvent.click(screen.getByRole('button', { name: 'Registar uso de Dia de chuva' }));
    return screen.getByLabelText('Data de uso');
  }

  it('regista o conjunto usado hoje (data por omissão) e mostra a confirmação', async () => {
    const api = novaApi();
    const registar = vi.spyOn(api.historico, 'registar');
    const campo = await abrirRegisto(api);
    expect(campo.value).toBe(dataDeHoje());

    fireEvent.click(screen.getByRole('button', { name: 'Registar' }));

    const hojeLegivel = dataDeHoje().split('-').reverse().join('/');
    expect(await screen.findByText(`Uso registado a ${hojeLegivel}.`)).toBeTruthy();
    expect(registar).toHaveBeenCalledWith({ idConjunto: 10, dataUso: dataDeHoje() });
    expect((await api.conjuntos.obter(10)).usos).toBe(3);
  });

  it('regista numa data passada escolhida pela pessoa', async () => {
    const api = novaApi();
    const registar = vi.spyOn(api.historico, 'registar');
    const campo = await abrirRegisto(api);

    fireEvent.change(campo, { target: { value: '2026-12-01' } });
    fireEvent.click(screen.getByRole('button', { name: 'Registar' }));

    expect(await screen.findByText('Uso registado a 01/12/2026.')).toBeTruthy();
    expect(registar).toHaveBeenCalledWith({ idConjunto: 10, dataUso: '2026-12-01' });
  });

  it('não deixa registar numa data futura', async () => {
    const api = novaApi();
    const registar = vi.spyOn(api.historico, 'registar');
    const campo = await abrirRegisto(api);

    fireEvent.change(campo, { target: { value: '2999-01-01' } });
    fireEvent.click(screen.getByRole('button', { name: 'Registar' }));

    expect(await screen.findByText('A data não pode ser no futuro.')).toBeTruthy();
    expect(registar).not.toHaveBeenCalled();
  });

  it('«Cancelar» fecha o formulário sem registar', async () => {
    const api = novaApi();
    const registar = vi.spyOn(api.historico, 'registar');
    await abrirRegisto(api);

    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));

    expect(screen.queryByLabelText('Data de uso')).toBeNull();
    expect(screen.getByRole('button', { name: 'Registar uso de Dia de chuva' })).toBeTruthy();
    expect(registar).not.toHaveBeenCalled();
  });

  it('se a API falhar: mostra o erro e deixa tentar outra vez', async () => {
    const api = novaApi();
    api.historico.registar = vi.fn(async () => {
      throw new Error('falhou');
    });
    await abrirRegisto(api);

    fireEvent.click(screen.getByRole('button', { name: 'Registar' }));

    expect(await screen.findByText('Não foi possível registar o uso. Tenta de novo.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Registar' }).disabled).toBe(false);
  });
});


describe('Histórico de utilização (HIS-02)', () => {
  const hoje = dataDeHoje();
  const semana = semanaDe(hoje);
  const titulosDosDias = () => screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);

  it('a lista de conjuntos tem a ligação para o histórico', async () => {
    abrir('/outfits');
    await screen.findByRole('heading', { level: 2, name: 'Dia de chuva' });
    expect(screen.getByRole('link', { name: 'Histórico' }).getAttribute('href')).toBe('/outfits/history');
  });

  it('mostra a semana atual, com o conjunto usado hoje agrupado no dia de hoje', async () => {
    abrir('/outfits/history');
    expect(await screen.findByRole('heading', { level: 1, name: 'Histórico' })).toBeTruthy();
    expect(screen.getByText(`${dataLegivel(semana.desde)} – ${dataLegivel(semana.ate)}`)).toBeTruthy();

    const dia = await screen.findByRole('region', { name: `${diaDaSemana(hoje)}, ${dataLegivel(hoje)}` });
    expect(within(dia).getByRole('link', { name: 'Dia de chuva' }).getAttribute('href')).toBe('/outfits/10');
    expect(within(dia).getByText(/3 peças · chuva · 17,5 °C/)).toBeTruthy();
    expect(screen.queryByText('Verão na praia')).toBeNull();
  });

  it('organiza os registos por data, do dia mais recente para o mais antigo', async () => {
    const api = novaApi();
    await api.historico.registar({ idConjunto: 9, dataUso: semana.desde });
    abrir('/outfits/history', api);
    await screen.findByText('Dia de chuva');

    const esperados = [...new Set([hoje, semana.desde])].map((d) => `${diaDaSemana(d)}, ${dataLegivel(d)}`);
    expect(titulosDosDias()).toEqual(esperados);
    expect(screen.getByText('Ida à faculdade')).toBeTruthy();
  });

  it('«Semana anterior» mostra a semana passada e «Esta semana» volta à atual', async () => {
    const api = novaApi();
    const listar = vi.spyOn(api.historico, 'listar');
    abrir('/outfits/history', api);
    await screen.findByText('Dia de chuva');
    expect(screen.getByRole('button', { name: 'Semana seguinte ›' }).disabled).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: '‹ Semana anterior' }));

    expect(await screen.findByText('Verão na praia')).toBeTruthy();
    expect(screen.queryByText('Dia de chuva')).toBeNull();
    expect(screen.queryByText(/Sugestão/)).toBeNull();
    expect(listar).toHaveBeenLastCalledWith({ from: somarDias(semana.desde, -7), to: somarDias(semana.ate, -7) });

    fireEvent.click(screen.getByRole('button', { name: 'Esta semana' }));
    expect(await screen.findByText('Dia de chuva')).toBeTruthy();
  });

  it('um uso registado na lista aparece no histórico', async () => {
    const api = novaApi();
    abrir('/outfits', api);
    await screen.findByRole('heading', { level: 2, name: 'Verão na praia' });
    fireEvent.click(screen.getByRole('button', { name: 'Registar uso de Verão na praia' }));
    fireEvent.click(screen.getByRole('button', { name: 'Registar' }));
    await screen.findByText(`Uso registado a ${dataLegivel(hoje)}.`);

    cleanup();
    abrir('/outfits/history', api);
    const dia = await screen.findByRole('region', { name: `${diaDaSemana(hoje)}, ${dataLegivel(hoje)}` });
    expect(within(dia).getByRole('link', { name: 'Verão na praia' })).toBeTruthy();
  });

  it('semana sem registos: mostra o estado vazio', async () => {
    abrir('/outfits/history', novaApi({ cenario: 'vazio' }));
    expect(await screen.findByRole('heading', { name: 'Sem registos nesta semana' })).toBeTruthy();
  });

  it('se a API falhar: mostra o erro', async () => {
    abrir('/outfits/history', novaApi({ cenario: 'erro' }));
    expect(await screen.findByRole('heading', { name: 'Algo correu mal' })).toBeTruthy();
  });
});

describe('Estatísticas de utilização (HIS-03)', () => {
  const nomesDe = (titulo) =>
    within(screen.getByRole('region', { name: titulo }))
      .getAllByRole('link')
      .map((ligacao) => ligacao.textContent);

  it('o histórico tem a ligação para as estatísticas', async () => {
    abrir('/outfits/history');
    await screen.findByRole('heading', { level: 1, name: 'Histórico' });
    expect(screen.getByRole('link', { name: 'Estatísticas' }).getAttribute('href')).toBe('/outfits/stats');
  });

  it('mostra as peças mais usadas e as menos usadas dos últimos 30 dias, sem repetir peças', async () => {
    abrir('/outfits/stats');
    await screen.findByRole('heading', { level: 2, name: 'Mais usadas' });

    expect(screen.getByRole('button', { name: 'Últimos 30 dias' }).getAttribute('aria-pressed')).toBe('true');
    expect(nomesDe('Mais usadas')).toEqual(['Calças de ganga', 'Sapatilhas', 'Botas de chuva', 'Calções de linho', 'Camisola de lã']);
    expect(within(screen.getByRole('region', { name: 'Mais usadas' })).getAllByText('2 vezes')).toHaveLength(2);
    expect(screen.getByRole('link', { name: 'Calças de ganga' }).getAttribute('href')).toBe('/pieces/45');

    expect(nomesDe('Menos usadas')).toEqual([
      'Blusão de ganga',
      'Botins de camurça',
      'Calças de fato de treino',
      'Camisa de algodão',
      'Camisola de gola alta',
    ]);
    expect(within(screen.getByRole('region', { name: 'Menos usadas' })).getAllByText('Nunca usada')).toHaveLength(5);
  });

  it('«Últimos 90 dias» conta também os usos mais antigos', async () => {
    const api = novaApi();
    await api.historico.registar({ idConjunto: 11, dataUso: somarDias(dataDeHoje(), -40) });
    const estatisticas = vi.spyOn(api.historico, 'estatisticas');
    abrir('/outfits/stats', api);
    await screen.findByRole('heading', { level: 2, name: 'Mais usadas' });
    expect(nomesDe('Mais usadas')[0]).toBe('Calças de ganga');

    fireEvent.click(screen.getByRole('button', { name: 'Últimos 90 dias' }));

    await waitFor(() => expect(nomesDe('Mais usadas')[0]).toBe('Sapatilhas'));
    expect(screen.getByText('3 vezes')).toBeTruthy();
    expect(estatisticas).toHaveBeenLastCalledWith({ periodo: '90d' });
    expect(screen.getByRole('button', { name: 'Últimos 90 dias' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('sem peças: mostra o estado vazio', async () => {
    abrir('/outfits/stats', novaApi({ cenario: 'vazio' }));
    expect(await screen.findByRole('heading', { name: 'Ainda não há peças' })).toBeTruthy();
  });

  it('se a API falhar: mostra o erro', async () => {
    abrir('/outfits/stats', novaApi({ cenario: 'erro' }));
    expect(await screen.findByRole('heading', { name: 'Algo correu mal' })).toBeTruthy();
  });
});
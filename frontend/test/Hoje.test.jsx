// Testes do ecrã Hoje (F5, SCRUM-115): tempo (SUG-01), «Meteorologia indisponível» e «Tentar de novo» (SUG-03),
// «Localização desligada» com o GPS e a pesquisa de cidades (SUG-04, SUG-05), a sugestão do dia (SUG-02, SUG-08)
// e, sem sugestão, os conjuntos guardados. Decisão «Today sem Recommendation Service».
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FornecedorApi } from '../src/api/ContextoApi.jsx';
import { ErroApi } from '../src/api/cliente.js';
import { criarApiFalsa } from '../src/api/falsos/index.js';
import { Hoje } from '../src/paginas/Hoje/Hoje.jsx';

const novaApi = (opcoes = {}) => criarApiFalsa({ atrasoMs: 0, ...opcoes });

/** API falsa como a real de agora: sem Recommendation Service (sugestao = null) nem Planner PAPI. */
function apiSemSugestao(opcoes) {
  const api = novaApi(opcoes);
  const obter = api.hoje.obter;
  api.hoje.obter = async () => ({ ...(await obter()), sugestao: null, proximosEventos: [] });
  return api;
}

function abrir(api = novaApi()) {
  render(
    <MemoryRouter>
      <FornecedorApi api={api}>
        <Hoje />
      </FornecedorApi>
    </MemoryRouter>,
  );
  return screen.findByRole('heading', { level: 1, name: 'Olá, Sara' });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  delete globalThis.navigator.geolocation;
});

describe('Ecrã Hoje (SCRUM-115)', () => {
  it('SUG-01: mostra o tempo da cidade guardada (temperatura, estado, máxima, mínima e chuva)', async () => {
    await abrir();
    const tempo = await screen.findByRole('region', { name: 'Tempo de hoje' });
    expect(within(tempo).getByText('Ponta Delgada')).toBeTruthy();
    expect(within(tempo).getByText('18°')).toBeTruthy(); // 17,5 arredondado
    expect(within(tempo).getByText('Chuva')).toBeTruthy();
    expect(within(tempo).getByText('Máx. 19°')).toBeTruthy();
    expect(within(tempo).getByText('Mín. 14°')).toBeTruthy();
    expect(within(tempo).getByText('Chuva 70%')).toBeTruthy();
  });

  it('SUG-03: sem meteorologia mostra «Meteorologia indisponível» e o resto do ecrã continua', async () => {
    await abrir(apiSemSugestao({ cenario: 'sem-meteo' }));
    expect(await screen.findByRole('heading', { name: 'Meteorologia indisponível' })).toBeTruthy();
    expect(await screen.findByRole('heading', { name: 'Os teus conjuntos' })).toBeTruthy();
  });

  it('SUG-03: «Tentar de novo» chama o /weather e troca só o cartão do tempo', async () => {
    const api = novaApi({ cenario: 'sem-meteo' });
    const previsao = { temperatura: 21, estado: 'limpo', min: 15, max: 23, chuva: 0, atualizadoEm: '2026-12-08T10:00:00Z' };
    const tentar = vi.spyOn(api.hoje, 'tentarMeteorologia').mockResolvedValue(previsao);
    const obterHoje = vi.spyOn(api.hoje, 'obter');
    await abrir(api);
    fireEvent.click(await screen.findByRole('button', { name: 'Tentar de novo' }));
    expect(await screen.findByText('21°')).toBeTruthy();
    expect(screen.getByText('Céu limpo')).toBeTruthy();
    expect(tentar).toHaveBeenCalledTimes(1);
    expect(obterHoje).toHaveBeenCalledTimes(1); // não volta a pedir o /today
  });

  it('SUG-03: se «Tentar de novo» falhar, avisa e mantém o botão', async () => {
    await abrir(novaApi({ cenario: 'sem-meteo' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Tentar de novo' }));
    expect(await screen.findByText('Continua indisponível. Tenta daqui a pouco.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Tentar de novo' })).toBeTruthy();
  });

  it('422 SEM_LOCALIZACAO: «Localização desligada» com «Permitir localização» e «Escolher cidade»', async () => {
    await abrir(novaApi({ cenario: 'sem-localizacao' }));
    expect(await screen.findByRole('heading', { name: 'Localização desligada' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Permitir localização' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Escolher cidade' })).toBeTruthy();
  });

  it('SUG-04 + SUG-05: escolher uma cidade grava a localização (com as coordenadas) e mostra o tempo', async () => {
    const api = novaApi({ cenario: 'sem-localizacao' });
    const guardar = vi.spyOn(api.conta, 'guardarLocalizacao');
    await abrir(api);
    fireEvent.click(await screen.findByRole('button', { name: 'Escolher cidade' }));
    fireEvent.change(screen.getByLabelText('Cidade'), { target: { value: 'Ponta' } });
    fireEvent.click(screen.getByRole('button', { name: 'Procurar' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Ponta Delgada, Portugal' }));
    await waitFor(() =>
      expect(guardar).toHaveBeenCalledWith({ localizacaoAtiva: false, cidade: 'Ponta Delgada', latitude: 37.74, longitude: -25.67 }),
    );
    expect(await screen.findByRole('region', { name: 'Tempo de hoje' })).toBeTruthy();
  });

  it('só cidades com alertas (SCRUM-103): uma cidade sem alertas não aparece na pesquisa', async () => {
    await abrir(novaApi({ cenario: 'sem-localizacao' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Escolher cidade' }));
    expect(screen.getByText(/Só aparecem as cidades com alertas meteorológicos/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Cidade'), { target: { value: 'Lisboa' } });
    fireEvent.click(screen.getByRole('button', { name: 'Procurar' }));
    expect(await screen.findByText('Ainda não há alertas meteorológicos para essa cidade.')).toBeTruthy();
  });

  it('só cidades com alertas (SCRUM-103): GPS longe de todas passa para «Escolher cidade»', async () => {
    globalThis.navigator.geolocation = {
      getCurrentPosition: (sucesso) => sucesso({ coords: { latitude: 38.72, longitude: -9.14 } }),
    };
    await abrir(novaApi({ cenario: 'sem-localizacao' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Permitir localização' }));
    expect(
      await screen.findByText('Ainda não há alertas meteorológicos na tua zona. Escolhe uma das cidades disponíveis.'),
    ).toBeTruthy();
    expect(screen.getByLabelText('Cidade')).toBeTruthy();
  });

  it('SUG-05: «Permitir localização» grava as coordenadas do GPS arredondadas a 2 casas (NFR-05)', async () => {
    globalThis.navigator.geolocation = {
      getCurrentPosition: (sucesso) => sucesso({ coords: { latitude: 37.74123, longitude: -25.66987 } }),
    };
    const api = novaApi({ cenario: 'sem-localizacao' });
    const guardar = vi.spyOn(api.conta, 'guardarLocalizacao');
    await abrir(api);
    fireEvent.click(await screen.findByRole('button', { name: 'Permitir localização' }));
    await waitFor(() => expect(guardar).toHaveBeenCalledWith({ localizacaoAtiva: true, latitude: 37.74, longitude: -25.67 }));
    expect(await screen.findByText('A tua localização')).toBeTruthy();
  });

  it('SUG-05: GPS recusado passa para «Escolher cidade»', async () => {
    globalThis.navigator.geolocation = { getCurrentPosition: (_sucesso, erro) => erro(new Error('recusado')) };
    await abrir(novaApi({ cenario: 'sem-localizacao' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Permitir localização' }));
    expect(await screen.findByText('Não foi possível obter a tua localização. Escolhe uma cidade.')).toBeTruthy();
    expect(screen.getByLabelText('Cidade')).toBeTruthy();
  });

  it('sugestao = null (sem Recommendation Service): mostra os conjuntos guardados com «Ver todos»', async () => {
    await abrir(apiSemSugestao());
    expect(await screen.findByRole('heading', { name: 'Os teus conjuntos' })).toBeTruthy();
    expect(screen.getByText('A sugestão do dia não está disponível de momento.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Ver todos' }).getAttribute('href')).toBe('/outfits');
    expect(screen.queryByRole('button', { name: 'Vestir isto' })).toBeNull();
  });

  it('sem sugestão e sem conjuntos: convida a criar um conjunto', async () => {
    await abrir(apiSemSugestao({ cenario: 'vazio' }));
    expect(await screen.findByText('Ainda não tens conjuntos guardados.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Criar conjunto' }).getAttribute('href')).toBe('/outfits/new');
  });

  it('SUG-01: com sugestão mostra as peças e os motivos', async () => {
    await abrir();
    expect(await screen.findByRole('heading', { name: 'Sugestão de hoje' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Porquê esta sugestão' })).toBeTruthy();
    expect(screen.getByText('Chuva prevista: peça impermeável')).toBeTruthy();
  });

  it('SUG-02: «Trocar» mostra outra sugestão; 409 SEM_ALTERNATIVAS mostra a mensagem', async () => {
    const api = novaApi();
    await abrir(api);
    fireEvent.click(await screen.findByRole('button', { name: 'Trocar' }));
    expect(await screen.findByText('Temperatura fresca: camisola de lã')).toBeTruthy();
    vi.spyOn(api.hoje, 'trocar').mockRejectedValue(new ErroApi(409, 'SEM_ALTERNATIVAS', 'Não há peças suficientes para outra sugestão'));
    fireEvent.click(screen.getByRole('button', { name: 'Trocar' }));
    expect(await screen.findByText('Não há peças suficientes para outra sugestão')).toBeTruthy();
  });

  it('SUG-08: «Vestir isto» regista o uso e esconde os botões', async () => {
    const api = novaApi();
    const aceitar = vi.spyOn(api.hoje, 'aceitar');
    await abrir(api);
    fireEvent.click(await screen.findByRole('button', { name: 'Vestir isto' }));
    expect(await screen.findByText('Registado no teu histórico. Bom dia!')).toBeTruthy();
    expect(aceitar).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Trocar' })).toBeNull();
  });

  it('coluna do desktop: «Em breve» só com eventos, e o cartão dos estilos com «Editar»', async () => {
    await abrir();
    expect(await screen.findByRole('heading', { name: 'Em breve' })).toBeTruthy();
    expect(screen.getByText('Jantar de curso')).toBeTruthy();
    expect(screen.getByText('Casual · Minimalista')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Editar' }).getAttribute('href')).toBe('/profile');
    cleanup();
    await abrir(apiSemSugestao());
    await screen.findByText('Casual · Minimalista');
    expect(screen.queryByRole('heading', { name: 'Em breve' })).toBeNull();
  });

  it('/today em baixo (503): o tempo mostra o estado de erro, mas o nome e os contadores ficam', async () => {
    const api = novaApi();
    vi.spyOn(api.hoje, 'obter').mockRejectedValue(new ErroApi(503, 'SERVICO_INDISPONIVEL', 'Serviço indisponível.'));
    await abrir(api);
    expect(await screen.findByText('Serviço indisponível.')).toBeTruthy();
    expect(screen.getAllByText(/peças/).length).toBeGreaterThan(0);
  });
});

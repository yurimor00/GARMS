// Testes do Perfil (F6, SCRUM-116): conta (nome e foto), estilo (até 3 estilos),
// notificações e localização (cidade ou GPS), com os estados de carregamento, vazio e erro.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FornecedorApi } from '../src/api/ContextoApi.jsx';
import { ErroApi } from '../src/api/cliente.js';
import { criarApiFalsa } from '../src/api/falsos/index.js';
import { Perfil } from '../src/paginas/Perfil/Perfil.jsx';

// Auth0 simulado: o Perfil usa o email da sessão e o logout
vi.mock('@auth0/auth0-react', () => ({
  useAuth0: () => ({ user: { email: 'sara@exemplo.pt' }, logout: vi.fn(), loginWithRedirect: vi.fn() }),
}));

const novaApi = (opcoes = {}) => criarApiFalsa({ atrasoMs: 0, ...opcoes });

function abrir(api = novaApi()) {
  render(
    <MemoryRouter initialEntries={['/profile']}>
      <FornecedorApi api={api}>
        <Perfil />
      </FornecedorApi>
    </MemoryRouter>,
  );
  return screen.findByRole('heading', { name: 'Conta' });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  delete globalThis.navigator.geolocation;
});

describe('Perfil (SCRUM-116)', () => {
  it('ACC-04: mostra o nome, o email (só de leitura) e os contadores', async () => {
    await abrir();
    expect(screen.getByLabelText('Nome').value).toBe('Sara Freire');
    expect(screen.getByText('Vem da conta com que inicias sessão: não se muda aqui.')).toBeTruthy();
    expect(screen.getByText(/24 peças/)).toBeTruthy();
  });

  it('sem peças: mostra o estado vazio com «Adicionar a primeira peça»', async () => {
    await abrir(novaApi({ cenario: 'vazio' }));
    expect(screen.getByText('Ainda não tens peças no guarda-roupa.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Adicionar a primeira peça' }).getAttribute('href')).toBe('/pieces/new');
  });

  it('erro ao carregar: mostra o erro com «Tentar de novo»', async () => {
    const api = novaApi();
    api.conta.obter = async () => {
      throw new ErroApi(503, 'SERVICO_INDISPONIVEL', 'Serviço temporariamente indisponível.');
    };
    render(
      <MemoryRouter>
        <FornecedorApi api={api}>
          <Perfil />
        </FornecedorApi>
      </MemoryRouter>,
    );
    expect(await screen.findByRole('heading', { name: 'Não foi possível carregar o perfil' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Tentar de novo' })).toBeTruthy();
  });

  it('PER-01: guarda o nome', async () => {
    const api = novaApi();
    await abrir(api);
    fireEvent.change(screen.getByLabelText('Nome'), { target: { value: 'Nome Novo' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar nome' }));
    expect(await screen.findByText('Nome guardado.')).toBeTruthy();
    expect((await api.conta.obter()).nome).toBe('Nome Novo');
  });

  it('PER-01: valida o nome e mostra o erro 422 da API', async () => {
    const api = novaApi();
    api.conta.alterarNome = vi.fn(async () => {
      throw new ErroApi(422, 'VALIDACAO', 'Há campos inválidos.', [{ campo: 'nome', erro: 'nome inválido' }]);
    });
    await abrir(api);

    fireEvent.change(screen.getByLabelText('Nome'), { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar nome' }));
    expect(screen.getByText('Escreve o teu nome.')).toBeTruthy();
    expect(api.conta.alterarNome).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Nome'), { target: { value: 'Nome Novo' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar nome' }));
    expect(await screen.findByText('nome inválido')).toBeTruthy();
  });

  it('PER-02: muda a foto e recusa tipos não suportados', async () => {
    await abrir();
    const ficheiro = screen.getByLabelText('Mudar foto');

    fireEvent.change(ficheiro, { target: { files: [new File(['x'], 'eu.gif', { type: 'image/gif' })] } });
    expect(screen.getByText('Só são aceites imagens JPEG, PNG ou WebP.')).toBeTruthy();

    fireEvent.change(ficheiro, { target: { files: [new File(['x'], 'eu.png', { type: 'image/png' })] } });
    expect(await screen.findByAltText('Foto de perfil')).toBeTruthy();
    expect(screen.getByText('Foto atualizada.')).toBeTruthy();
  });

  it('PER-05: até 3 estilos; as opções das sugestões não aparecem e mantêm-se ao guardar (#74)', async () => {
    const api = novaApi();
    await abrir(api);
    expect(screen.getByLabelText('Casual').checked).toBe(true);
    expect(screen.getByLabelText('Minimalista').checked).toBe(true);

    fireEvent.click(screen.getByLabelText('Elegante'));
    expect(screen.getByLabelText('Boho').disabled).toBe(true); // já há 3 estilos
    expect(screen.queryByText(/sugest/i)).toBeNull();
    expect(screen.queryByLabelText('Aprender com o que uso')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Guardar preferências' }));

    expect(await screen.findByText('Preferências guardadas.')).toBeTruthy();
    const guardadas = await api.conta.obterPreferencias();
    expect(guardadas.estilos).toEqual(['casual', 'minimalista', 'elegante']);
    expect(guardadas).toMatchObject({ priorizarFavorito: true, evitarRepeticao: true, aprenderComUso: true });
  });

  it('PER-06: desliga as notificações e volta atrás se a API falhar', async () => {
    const api = novaApi();
    await abrir(api);
    const interruptor = screen.getByLabelText('Receber alertas meteorológicos');
    expect(interruptor.checked).toBe(true);

    fireEvent.click(interruptor);
    await waitFor(async () => expect((await api.conta.obterPreferencias()).notificacoesAtivas).toBe(false));
    await waitFor(() => expect(interruptor.disabled).toBe(false)); // espera que o pedido acabe

    api.conta.guardarNotificacoes = async () => {
      throw new ErroApi(503, 'SERVICO_INDISPONIVEL', 'Serviço temporariamente indisponível.');
    };
    fireEvent.click(interruptor);
    expect(await screen.findByText('Serviço temporariamente indisponível.')).toBeTruthy();
    expect(interruptor.checked).toBe(false);
  });

  it('SCRUM-97: os dois interruptores guardam preferências distintas e mantêm-nas ao reabrir o perfil', async () => {
    const api = novaApi();
    await abrir(api);
    const tempo = screen.getByLabelText('Receber alertas meteorológicos');
    const eventos = screen.getByLabelText('Receber lembretes de eventos');
    expect(tempo.checked).toBe(true);
    expect(eventos.checked).toBe(false);

    fireEvent.click(eventos);
    await waitFor(() => expect(eventos.disabled).toBe(false));
    expect((await api.conta.obterPreferencias())).toMatchObject({ notificacoesAtivas: true, lembretesEventosAtivos: true });
    fireEvent.click(tempo);
    await waitFor(() => expect(tempo.disabled).toBe(false));
    expect((await api.conta.obterPreferencias())).toMatchObject({ notificacoesAtivas: false, lembretesEventosAtivos: true });

    cleanup();
    await abrir(api); // mesma API: simula uma nova leitura a partir das preferências guardadas
    expect(screen.getByLabelText('Receber alertas meteorológicos').checked).toBe(false);
    expect(screen.getByLabelText('Receber lembretes de eventos').checked).toBe(true);
  });

  it('SUG-04 + SUG-05: só grava uma cidade escolhida da lista, com as coordenadas', async () => {
    const api = novaApi();
    const guardar = vi.spyOn(api.conta, 'guardarLocalizacao');
    await abrir(api);
    expect(screen.getByText(/A usar a cidade: Ponta Delgada\./)).toBeTruthy();

    // Sem cidade escolhida da lista: não grava
    fireEvent.click(screen.getByRole('button', { name: 'Guardar localização' }));
    expect(screen.getByText('Procura e escolhe uma cidade da lista.')).toBeTruthy();
    expect(guardar).not.toHaveBeenCalled();

    // Cidade sem alertas: não aparece
    const cidade = screen.getByLabelText('Cidade');
    fireEvent.change(cidade, { target: { value: 'Lisboa' } });
    fireEvent.click(screen.getByRole('button', { name: 'Procurar' }));
    expect(await screen.findByText('Ainda não há alertas meteorológicos para essa cidade.')).toBeTruthy();

    // Uma só cidade encontrada: fica escolhida
    fireEvent.change(cidade, { target: { value: 'ponta' } });
    fireEvent.click(screen.getByRole('button', { name: 'Procurar' }));
    const botao = await screen.findByRole('button', { name: 'Ponta Delgada, Portugal' });
    expect(botao.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Guardar localização' }));
    expect(await screen.findByText('Localização guardada.')).toBeTruthy();
    expect(guardar).toHaveBeenCalledWith({ localizacaoAtiva: false, cidade: 'Ponta Delgada', latitude: 37.74, longitude: -25.67 });
  });

  it('SUG-05: GPS longe das cidades com alertas passa para a escolha da cidade', async () => {
    Object.defineProperty(globalThis.navigator, 'geolocation', {
      configurable: true,
      value: { getCurrentPosition: (sucesso) => sucesso({ coords: { latitude: 38.72, longitude: -9.14 } }) },
    });
    const api = novaApi();
    await abrir(api);

    fireEvent.click(screen.getByLabelText('Usar a minha localização (GPS)'));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar localização' }));

    expect(
      await screen.findByText('Ainda não há alertas meteorológicos na tua zona. Escolhe uma das cidades disponíveis.'),
    ).toBeTruthy();
    expect(screen.getByLabelText('Cidade')).toBeTruthy();
    expect((await api.conta.obterPreferencias()).cidade).toBe('Ponta Delgada'); // ficou a anterior
  });

  it('SUG-05: com GPS, envia as coordenadas arredondadas a 2 casas', async () => {
    Object.defineProperty(globalThis.navigator, 'geolocation', {
      configurable: true,
      value: { getCurrentPosition: (sucesso) => sucesso({ coords: { latitude: 37.7412, longitude: -25.6756 } }) },
    });
    const api = novaApi();
    const guardar = vi.spyOn(api.conta, 'guardarLocalizacao');
    await abrir(api);

    fireEvent.click(screen.getByLabelText('Usar a minha localização (GPS)'));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar localização' }));

    expect(await screen.findByText('Localização guardada.')).toBeTruthy();
    expect(guardar).toHaveBeenCalledWith({ localizacaoAtiva: true, latitude: 37.74, longitude: -25.68 });
  });

  it('US16: sem permissão de GPS, passa para a escolha da cidade', async () => {
    Object.defineProperty(globalThis.navigator, 'geolocation', {
      configurable: true,
      value: { getCurrentPosition: (_sucesso, falha) => falha({ code: 1, message: 'User denied Geolocation' }) },
    });
    const api = novaApi();
    const guardar = vi.spyOn(api.conta, 'guardarLocalizacao');
    await abrir(api);

    fireEvent.click(screen.getByLabelText('Usar a minha localização (GPS)'));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar localização' }));

    expect(await screen.findByText('Não foi possível obter a tua localização. Escolhe uma cidade.')).toBeTruthy();
    expect(screen.getByLabelText('Cidade')).toBeTruthy();
    expect(guardar).not.toHaveBeenCalled();
  });
});
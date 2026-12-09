// Faixa dos alertas meteorológicos (SUG-06, SCRUM-103): o componente sozinho e dentro da moldura da app,
// com um socket falso no lugar do socket.io-client.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FaixaAlertas } from '../src/componentes/FaixaAlertas.jsx';
import { Layout } from '../src/componentes/Layout.jsx';

const auth0 = vi.hoisted(() => ({ estado: {} }));
vi.mock('@auth0/auth0-react', () => ({ useAuth0: () => auth0.estado }));

// A moldura só liga ao /ws com a API real (sem dados falsos)
vi.mock('../src/config.js', () => ({ config: { auth0: {}, dadosFalsos: false } }));

const socketFalso = vi.hoisted(() => {
  const ouvintes = {};
  return {
    ouvintes,
    socket: {
      active: false,
      on: (evento, fn) => {
        ouvintes[evento] = fn;
      },
      connect: () => {},
      disconnect: () => {},
      removeAllListeners: () => {},
    },
  };
});
vi.mock('socket.io-client', () => ({ io: () => socketFalso.socket }));

const CHUVA = {
  alertId: 'chuva-1',
  fase: 'START',
  titulo: 'Chuva forte',
  descricao: 'Chuva forte prevista em Ponta Delgada.',
  inicio: null,
  fim: null,
};
const VENTO = { ...CHUVA, alertId: 'vento-1', titulo: 'Vento forte', descricao: null };

beforeEach(() => {
  auth0.estado = { isAuthenticated: true, getAccessTokenSilently: vi.fn(async () => 'token') };
});
afterEach(cleanup);

describe('FaixaAlertas', () => {
  it('sem alertas não mostra nada', () => {
    const { container } = render(<FaixaAlertas alertas={[]} aoEsconder={() => {}} />);
    expect(container.innerHTML).toBe('');
  });

  it('mostra o rótulo, o título e a descrição de cada alerta, empilhados', () => {
    render(<FaixaAlertas alertas={[CHUVA, VENTO]} aoEsconder={() => {}} />);
    const [chuva, vento] = screen.getAllByRole('alert');
    expect(within(chuva).getByText('Alerta meteorológico')).toBeTruthy();
    expect(within(chuva).getByText('Chuva forte')).toBeTruthy();
    expect(within(chuva).getByText('Chuva forte prevista em Ponta Delgada.')).toBeTruthy();
    expect(within(vento).getByText('Vento forte')).toBeTruthy();
  });

  it('mostra quando é o alerta (fase e horas)', () => {
    const fim = new Date(Date.now() + 3 * 60 * 60 * 1000);
    const horaFim = new Intl.DateTimeFormat('pt-PT', { hour: '2-digit', minute: '2-digit', hour12: false }).format(fim);
    render(<FaixaAlertas alertas={[CHUVA, { ...VENTO, fase: 'PRIOR' }]} aoEsconder={() => {}} />);
    const [chuva, vento] = screen.getAllByRole('alert');
    expect(within(chuva).getByText('Em curso')).toBeTruthy();
    expect(within(vento).getByText('Previsto')).toBeTruthy();
    cleanup();
    render(<FaixaAlertas alertas={[{ ...CHUVA, fim: fim.toISOString() }]} aoEsconder={() => {}} />);
    // «às 18:00» no mesmo dia, «10/12 às 18:00» se o fim já for amanhã
    const texto = screen.getByText((conteudo) => conteudo.startsWith('Em curso até ')).textContent;
    expect(texto.endsWith(`às ${horaFim}`)).toBe(true);
  });

  it('o «×» chama aoEsconder com o alertId', () => {
    const aoEsconder = vi.fn();
    render(<FaixaAlertas alertas={[CHUVA]} aoEsconder={aoEsconder} />);
    fireEvent.click(screen.getByRole('button', { name: 'Esconder alerta: Chuva forte' }));
    expect(aoEsconder).toHaveBeenCalledWith('chuva-1');
  });
});

describe('Layout com a faixa', () => {
  const abrir = () =>
    render(
      <MemoryRouter>
        <Layout />
      </MemoryRouter>,
    );
  const emitir = (alerta) => act(() => socketFalso.ouvintes['weather:alert'](alerta));

  it('um weather:alert mostra a faixa, uma fase nova atualiza-a e END tira-a', () => {
    abrir();
    expect(screen.queryByRole('alert')).toBeNull();

    emitir({ ...CHUVA, fase: 'PRIOR' });
    expect(screen.getByRole('alert').textContent).toContain('Chuva forte');

    emitir({ ...CHUVA, titulo: 'Chuva muito forte' });
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getByRole('alert').textContent).toContain('Chuva muito forte');

    emitir({ ...CHUVA, fase: 'END' });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('o «×» esconde o alerta', () => {
    abrir();
    emitir(CHUVA);
    fireEvent.click(screen.getByRole('button', { name: 'Esconder alerta: Chuva forte' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

import { afterEach, describe, it, expect, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { BotaoFavorito } from '../src/paginas/Peca/BotaoFavorito.jsx';

afterEach(cleanup);

describe('BotaoFavorito', () => {
  it('marca como favorita e chama a ação com true', async () => {
    const aoAlternar = vi.fn().mockResolvedValue();
    render(<BotaoFavorito favorita={false} aoAlternar={aoAlternar} />);
    const botao = screen.getByRole('button', { name: 'Marcar como favorita' });
    fireEvent.click(botao);
    await waitFor(() => expect(aoAlternar).toHaveBeenCalledWith(true));
    expect(botao.getAttribute('aria-pressed')).toBe('true');
  });

  it('reverte e mostra erro se a ação falhar', async () => {
    const aoAlternar = vi.fn().mockRejectedValue(new Error('falhou'));
    render(<BotaoFavorito favorita={false} aoAlternar={aoAlternar} />);
    fireEvent.click(screen.getByRole('button'));
    await screen.findByRole('alert');
    expect(screen.getByRole('button').getAttribute('aria-pressed')).toBe('false');
  });
});
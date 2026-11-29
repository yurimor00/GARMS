// Testes do hook usePedido: a carregar → dados | erro, e recarregar.
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { usePedido } from '../src/api/usePedido.js';

afterEach(cleanup);

describe('usePedido', () => {
  it('começa a carregar e depois tem os dados', async () => {
    const { result } = renderHook(() => usePedido(() => Promise.resolve({ ok: 1 }), []));
    expect(result.current.aCarregar).toBe(true);
    await waitFor(() => expect(result.current.aCarregar).toBe(false));
    expect(result.current.dados).toEqual({ ok: 1 });
    expect(result.current.erro).toBeNull();
  });

  it('o erro do pedido fica em «erro» e recarregar repete o pedido', async () => {
    const carregar = vi.fn().mockRejectedValueOnce(new Error('falhou')).mockResolvedValueOnce('segunda');
    const { result } = renderHook(() => usePedido(carregar, []));
    await waitFor(() => expect(result.current.erro?.message).toBe('falhou'));
    act(() => result.current.recarregar());
    expect(result.current.aCarregar).toBe(true);
    await waitFor(() => expect(result.current.dados).toBe('segunda'));
    expect(carregar).toHaveBeenCalledTimes(2);
  });

  it('repete o pedido quando as dependências mudam (comparadas pelo valor)', async () => {
    const carregar = vi.fn(async () => 'x');
    const { rerender, result } = renderHook(({ filtros }) => usePedido(carregar, [filtros]), {
      initialProps: { filtros: { page: 1 } },
    });
    await waitFor(() => expect(result.current.aCarregar).toBe(false));
    rerender({ filtros: { page: 1 } }); // objeto novo, mesmo valor: não repete
    expect(carregar).toHaveBeenCalledTimes(1);
    rerender({ filtros: { page: 2 } });
    await waitFor(() => expect(carregar).toHaveBeenCalledTimes(2));
  });
});

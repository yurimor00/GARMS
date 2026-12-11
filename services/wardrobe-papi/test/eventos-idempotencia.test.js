import { describe, expect, it, vi } from 'vitest';
import { criarTratamentoEventos } from '../src/eventos.js';

describe('SCRUM-49: entregas repetidas de user.deleted', () => {
  const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn() };
  it('repetir user.deleted volta a pedir uma limpeza idempotente, sem deduplicação em memória', async () => {
    const apagarFotosDoUtilizador = vi.fn(async () => undefined);
    const tratar = criarTratamentoEventos({ wardrobeSapi: { apagarFotosDoUtilizador }, logger });
    const envelope = { eventId: 'evento-7', type: 'user.deleted', idUtilizador: 7 };
    await tratar(envelope);
    await tratar(envelope);
    expect(apagarFotosDoUtilizador).toHaveBeenCalledTimes(2);
    expect(apagarFotosDoUtilizador).toHaveBeenNthCalledWith(1, 7);
    expect(apagarFotosDoUtilizador).toHaveBeenNthCalledWith(2, 7);
  });

  it('falha no primeiro evento obriga a nova entrega e não ignora a segunda', async () => {
    const apagarFotosDoUtilizador = vi.fn()
      .mockRejectedValueOnce(new Error('falha temporária'))
      .mockResolvedValueOnce(undefined);
    const tratar = criarTratamentoEventos({ wardrobeSapi: { apagarFotosDoUtilizador }, logger });
    const envelope = { eventId: 'evento-7', type: 'user.deleted', idUtilizador: 7 };
    await expect(tratar(envelope)).rejects.toThrow('falha temporária');
    await expect(tratar(envelope)).resolves.toBeUndefined();
    expect(apagarFotosDoUtilizador).toHaveBeenCalledTimes(2);
  });
});

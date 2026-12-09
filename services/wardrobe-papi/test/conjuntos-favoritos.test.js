import { describe, expect, it, vi } from 'vitest';
import { criarClienteWardrobeSapi } from '../src/wardrobeSapi.js';
import { criarServicoConjuntos, EVENTO_FAVORITO } from '../src/conjuntos.js';

describe('Wardrobe PAPI — OTF-06 favorito via PATCH na SAPI', () => {
  it('envia PATCH /outfits/:idConjunto com { conjuntoFavorito } e publica evento', async () => {
    const fetchMock = vi.fn(async (url, init) => {
      return new Response(
        JSON.stringify({
          idConjunto: 9,
          idUtilizador: 7,
          nome: 'Conjunto 9',
          codigoEstilo: 'casual',
          conjuntoFavorito: true,
          pecas: [],
          usos: 0,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const wardrobeSapi = criarClienteWardrobeSapi({
      url: 'http://wardrobe-sapi.local/api/v1',
      chaveInterna: 'segredo',
      fetch: fetchMock,
    });

    const eventos = { publicarSemFalhar: vi.fn(async () => ({})) };
    const servico = criarServicoConjuntos({ wardrobeSapi, eventos });

    const res = await servico.marcarFavorito(7, 9, true);

    expect(res).toEqual({ conjuntoFavorito: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [chamadaUrl, chamadaInit] = fetchMock.mock.calls[0];
    expect(String(chamadaUrl)).toContain('/outfits/9?idUtilizador=7');
    expect(chamadaInit.method).toBe('PATCH');
    expect(JSON.parse(chamadaInit.body)).toEqual({ conjuntoFavorito: true });
    expect(eventos.publicarSemFalhar).toHaveBeenCalledWith(EVENTO_FAVORITO, {
      idUtilizador: 7,
      data: { tipo: 'conjunto', idConjunto: 9, conjuntoFavorito: true },
    });
  });
});
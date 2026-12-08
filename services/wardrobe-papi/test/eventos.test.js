// SCRUM-99 (PER-08): tratamento do user.deleted pela Wardrobe PAPI, com uma Wardrobe SAPI falsa.
import { describe, expect, it, vi } from 'vitest';
import { criarLogger, servicoIndisponivel } from '@garms/common';
import { criarTratamentoEventos, FILA_EVENTOS } from '../src/eventos.js';
import { criarClienteWardrobeSapi } from '../src/wardrobeSapi.js';

const logger = criarLogger({ servico: 'wardrobe-papi', nivel: 'silent' });
const envelope = (extra = {}) => ({ eventId: 'e1', type: 'user.deleted', version: 1, idUtilizador: 7, data: {}, ...extra });

function montar(apagar = vi.fn(async () => {})) {
  const wardrobeSapi = { apagarFotosDoUtilizador: apagar };
  return { tratar: criarTratamentoEventos({ wardrobeSapi, logger }), apagar };
}

describe('user.deleted (PER-08)', () => {
  it('consome a fila da topologia (deploy/rabbitmq/definitions.json)', () => {
    expect(FILA_EVENTOS).toBe('wardrobe-papi.events');
  });

  it('apaga as fotos do utilizador do evento', async () => {
    const { tratar, apagar } = montar();
    await tratar(envelope());
    expect(apagar).toHaveBeenCalledWith(7);
  });

  it('ignora outros eventos', async () => {
    const { tratar, apagar } = montar();
    await tratar(envelope({ type: 'user.preferences.updated' }));
    expect(apagar).not.toHaveBeenCalled();
  });

  it.each([[undefined], [0], ['7'], [7.5]])('ignora (sem repetir) um idUtilizador inválido: %s', async (idUtilizador) => {
    const { tratar, apagar } = montar();
    await expect(tratar(envelope({ idUtilizador }))).resolves.toBeUndefined();
    expect(apagar).not.toHaveBeenCalled();
  });

  it('se a Wardrobe SAPI falhar, lança (o RabbitMQ entrega de novo)', async () => {
    const { tratar } = montar(vi.fn(async () => Promise.reject(servicoIndisponivel())));
    await expect(tratar(envelope())).rejects.toMatchObject({ estado: 503 });
  });
});

describe('Wardrobe SAPI: apagarFotosDoUtilizador (DELETE /photos)', () => {
  function clienteCom(estado) {
    const pedidos = [];
    const fetch = async (url, opcoes) => {
      pedidos.push({ url, metodo: opcoes.method });
      return new Response(estado === 204 ? null : JSON.stringify({ codigo: 'X', mensagem: 'x' }), { status: estado });
    };
    return { cliente: criarClienteWardrobeSapi({ url: 'http://wardrobe-sapi:3002/api/v1', chaveInterna: 'x', fetch }), pedidos };
  }

  it('204: resolve, com o idUtilizador na query', async () => {
    const { cliente, pedidos } = clienteCom(204);
    await cliente.apagarFotosDoUtilizador(7);
    expect(pedidos[0]).toEqual({ metodo: 'DELETE', url: 'http://wardrobe-sapi:3002/api/v1/photos?idUtilizador=7' });
  });

  it.each([[503], [500], [422]])('%s: lança 503', async (estado) => {
    const { cliente } = clienteCom(estado);
    await expect(cliente.apagarFotosDoUtilizador(7)).rejects.toMatchObject({ estado: 503 });
  });
});
// SCRUM-99 (PER-08): DELETE /me no cliente da Account PAPI, com um fetch falso.
import { describe, expect, it } from 'vitest';
import { criarClienteAccountPapi } from '../src/accountPapi.js';

function clienteCom(estado, corpo) {
  const pedidos = [];
  const fetch = async (url, opcoes) => {
    pedidos.push({ url, metodo: opcoes.method, cabecalhos: opcoes.headers });
    return new Response(corpo === undefined ? null : JSON.stringify(corpo), { status: estado });
  };
  return { cliente: criarClienteAccountPapi({ url: 'http://account-papi:3004/api/v1', chaveInterna: 'x', fetch }), pedidos };
}

describe('Account PAPI: eliminarConta (DELETE /me)', () => {
  it('204: true, com o X-User-Id do utilizador', async () => {
    const { cliente, pedidos } = clienteCom(204);
    expect(await cliente.eliminarConta(7)).toBe(true);
    expect(pedidos[0]).toMatchObject({ metodo: 'DELETE', url: 'http://account-papi:3004/api/v1/me' });
    expect(new Headers(pedidos[0].cabecalhos).get('X-User-Id')).toBe('7');
  });

  it('404: null (a conta já não existia)', async () => {
    const { cliente } = clienteCom(404, { codigo: 'NAO_ENCONTRADO', mensagem: 'x' });
    expect(await cliente.eliminarConta(7)).toBeNull();
  });

  it('502 AUTH_INDISPONIVEL: passa tal como veio', async () => {
    const { cliente } = clienteCom(502, { codigo: 'AUTH_INDISPONIVEL', mensagem: 'Não foi possível eliminar a conta. Tente daqui a pouco.' });
    await expect(cliente.eliminarConta(7)).rejects.toMatchObject({ estado: 502, codigo: 'AUTH_INDISPONIVEL' });
  });

  it.each([[500], [422], [401]])('%s: 503 SERVICO_INDISPONIVEL', async (estado) => {
    const { cliente } = clienteCom(estado, { codigo: 'X', mensagem: 'x' });
    await expect(cliente.eliminarConta(7)).rejects.toMatchObject({ estado: 503, codigo: 'SERVICO_INDISPONIVEL' });
  });
});
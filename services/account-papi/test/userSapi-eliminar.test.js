// SCRUM-99 (PER-08): DELETE /users/{idUtilizador} no cliente da User SAPI, com um fetch falso.
import { describe, expect, it } from 'vitest';
import { criarClienteUserSapi } from '../src/userSapi.js';

function clienteCom(estado, corpo) {
  const pedidos = [];
  const fetch = async (url, opcoes) => {
    pedidos.push({ url, metodo: opcoes.method });
    return new Response(corpo === undefined ? null : JSON.stringify(corpo), { status: estado });
  };
  return { cliente: criarClienteUserSapi({ url: 'http://user-sapi:3001/api/v1', chaveInterna: 'x', fetch }), pedidos };
}

describe('User SAPI: eliminar (DELETE /users/{idUtilizador})', () => {
  it('204: true', async () => {
    const { cliente, pedidos } = clienteCom(204);
    expect(await cliente.eliminar(7)).toBe(true);
    expect(pedidos[0]).toEqual({ metodo: 'DELETE', url: 'http://user-sapi:3001/api/v1/users/7' });
  });

  it('404: false (já não existia)', async () => {
    const { cliente } = clienteCom(404, { codigo: 'NAO_ENCONTRADO', mensagem: 'x' });
    expect(await cliente.eliminar(7)).toBe(false);
  });

  it('500: 503 SERVICO_INDISPONIVEL', async () => {
    const { cliente } = clienteCom(500, { codigo: 'ERRO_INTERNO', mensagem: 'x' });
    await expect(cliente.eliminar(7)).rejects.toMatchObject({ estado: 503, codigo: 'SERVICO_INDISPONIVEL' });
  });
});
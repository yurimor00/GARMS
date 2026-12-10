// Cliente da Weather SAPI (SCRUM-103, só cidades com alertas) com um fetch falso: caminho pedido e o que cada
// estado HTTP dá. O transporte (chave interna, correlationId, timeout) já é testado no @garms/common.
import { describe, expect, it } from 'vitest';
import { criarClienteWeatherSapi } from '../src/weatherSapi.js';

const PONTA_DELGADA = { cidade: 'Ponta Delgada', pais: 'Portugal', latitude: 37.74, longitude: -25.67 };

function clienteCom(estado, corpo) {
  const pedidos = [];
  const fetch = async (url, opcoes) => {
    pedidos.push({ url, metodo: opcoes.method });
    return new Response(corpo === undefined ? null : JSON.stringify(corpo), { status: estado });
  };
  const cliente = criarClienteWeatherSapi({ url: 'http://weather-sapi:3003/api/v1', chaveInterna: 'x', fetch });
  return { cliente, pedidos };
}

describe('Weather SAPI: cidadeMaisProxima (GET /locations/nearest)', () => {
  it('200: devolve a cidade com alertas', async () => {
    const { cliente, pedidos } = clienteCom(200, PONTA_DELGADA);
    expect(await cliente.cidadeMaisProxima(37.75, -25.66)).toEqual(PONTA_DELGADA);
    expect(pedidos[0]).toEqual({
      metodo: 'GET',
      url: 'http://weather-sapi:3003/api/v1/locations/nearest?latitude=37.75&longitude=-25.66',
    });
  });

  it('404: null (fora das zonas com alertas)', async () => {
    const { cliente } = clienteCom(404, { codigo: 'NAO_ENCONTRADO', mensagem: 'x' });
    expect(await cliente.cidadeMaisProxima(38.72, -9.14)).toBeNull();
  });

  it.each([
    ['401 (chave interna errada)', 401, { codigo: 'NAO_AUTORIZADO', mensagem: 'x' }],
    ['422 (bug: coordenadas inválidas)', 422, { codigo: 'VALIDACAO', mensagem: 'x' }],
    ['500', 500, { codigo: 'ERRO_INTERNO', mensagem: 'x' }],
    ['200 sem cidade', 200, { latitude: 37.74, longitude: -25.67 }],
  ])('%s: 503', async (_, estado, corpo) => {
    const { cliente } = clienteCom(estado, corpo);
    await expect(cliente.cidadeMaisProxima(37.74, -25.67)).rejects.toMatchObject({
      estado: 503,
      codigo: 'SERVICO_INDISPONIVEL',
    });
  });
});

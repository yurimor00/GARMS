// SCRUM-126, SCRUM-103: cliente da Weather SAPI (GET /forecast, GET /geocoding e GET /alerts/active), contra um servidor local que faz de
// SAPI. Leitura direta da EAPI (regra 2). Os 422 previstos no contrato passam para a app; tudo o resto
// (503 do Open-Meteo, chave errada, sem resposta, corpo estranho) é 503 METEO_INDISPONIVEL.
import express from 'express';
import { afterEach, describe, expect, it } from 'vitest';
import { criarClienteWeatherSapi } from '../src/weatherSapi.js';

const PREVISAO = { temperatura: 17.5, estado: 'chuva', min: 14, max: 19, chuva: 70, atualizadoEm: '2026-12-08T08:00:00Z' };
const CIDADE = { cidade: 'Ponta Delgada', pais: 'Portugal', latitude: 37.74, longitude: -25.67 };
const INDISPONIVEL = { estado: 503, codigo: 'METEO_INDISPONIVEL' };
let servidor;

async function sapiFalsa(responder, timeoutMs = 2000) {
  const recebido = {};
  const app = express();
  app.use((req, res) => {
    recebido.metodo = req.method;
    recebido.caminho = req.path;
    recebido.consulta = req.query;
    recebido.cabecalhos = req.headers;
    responder(res);
  });
  await new Promise((resolve) => {
    servidor = app.listen(0, '127.0.0.1', resolve);
  });
  const url = `http://127.0.0.1:${servidor.address().port}/api/v1`;
  return { recebido, cliente: criarClienteWeatherSapi({ url, chaveInterna: 'chave-de-teste', timeoutMs }) };
}

afterEach(
  () =>
    new Promise((resolve) => {
      if (!servidor) return resolve();
      servidor.closeAllConnections();
      servidor.close(resolve);
      servidor = undefined;
    }),
);

describe('Weather SAPI: obterPrevisao (GET /forecast, SUG-03)', () => {
  it('200: devolve só os campos da Meteorologia; envia a chave interna e as coordenadas', async () => {
    const { cliente, recebido } = await sapiFalsa((res) => res.json({ ...PREVISAO, extra: 1 }));
    expect(await cliente.obterPrevisao({ latitude: 37.74, longitude: -25.67 })).toEqual(PREVISAO);
    expect(recebido).toMatchObject({ metodo: 'GET', caminho: '/api/v1/forecast', consulta: { latitude: '37.74', longitude: '-25.67' } });
    expect(recebido.cabecalhos['x-internal-api-key']).toBe('chave-de-teste');
  });

  it('com a cidade: só a cidade segue (os campos sem valor não vão no pedido)', async () => {
    const { cliente, recebido } = await sapiFalsa((res) => res.json(PREVISAO));
    await cliente.obterPrevisao({ cidade: 'Lisboa', latitude: undefined, longitude: null });
    expect(recebido.consulta).toEqual({ cidade: 'Lisboa' });
  });

  it('422 SEM_LOCALIZACAO ou VALIDACAO: passa para a app tal como veio', async () => {
    const erro = { codigo: 'VALIDACAO', mensagem: 'Há campos inválidos.', campos: [{ campo: 'latitude', erro: 'x' }] };
    const { cliente } = await sapiFalsa((res) => res.status(422).json(erro));
    await expect(cliente.obterPrevisao({ latitude: 99, longitude: 0 })).rejects.toMatchObject({
      estado: 422,
      codigo: 'VALIDACAO',
      campos: erro.campos,
    });
  });

  it('503 do Open-Meteo, 401 da chave ou resposta sem os campos: 503 METEO_INDISPONIVEL', async () => {
    for (const [estado, corpo] of [[503, { codigo: 'METEO_INDISPONIVEL', mensagem: 'x' }], [401, {}], [200, { estado: 'sol' }]]) {
      const { cliente } = await sapiFalsa((res) => res.status(estado).json(corpo));
      await expect(cliente.obterPrevisao({ cidade: 'Lisboa' }), String(estado)).rejects.toMatchObject(INDISPONIVEL);
      await new Promise((resolve) => servidor.close(resolve));
      servidor = undefined;
    }
  });

  it('SAPI desligada ou sem resposta a tempo: 503 METEO_INDISPONIVEL', async () => {
    const { cliente } = await sapiFalsa(() => {}, 200);
    await expect(cliente.obterPrevisao({ cidade: 'Lisboa' })).rejects.toMatchObject(INDISPONIVEL);
  });
});

describe('Weather SAPI: procurarCidades (GET /geocoding, SUG-04)', () => {
  it('200: lista de Cidade só com os quatro campos', async () => {
    const { cliente, recebido } = await sapiFalsa((res) => res.json([{ ...CIDADE, populacao: 1 }]));
    expect(await cliente.procurarCidades('Ponta')).toEqual([CIDADE]);
    expect(recebido).toMatchObject({ caminho: '/api/v1/geocoding', consulta: { q: 'Ponta' } });
  });

  it('422 PESQUISA_CURTA passa para a app', async () => {
    const { cliente } = await sapiFalsa((res) => res.status(422).json({ codigo: 'PESQUISA_CURTA', mensagem: 'Pesquisa com menos de 2 letras.' }));
    await expect(cliente.procurarCidades('P')).rejects.toMatchObject({ estado: 422, codigo: 'PESQUISA_CURTA' });
  });

  it('resposta que não é uma lista: 503 METEO_INDISPONIVEL', async () => {
    const { cliente } = await sapiFalsa((res) => res.json({ cidades: [] }));
    await expect(cliente.procurarCidades('Ponta')).rejects.toMatchObject(INDISPONIVEL);
  });
});

describe('Weather SAPI: alertasAtivos (GET /alerts/active, SUG-06)', () => {
  const ATIVO = {
    alertId: 'a1',
    fase: 'START',
    titulo: 'Chuva forte',
    descricao: null,
    inicio: '2026-12-09T10:00:00.000Z',
    fim: null,
  };

  it('200: lista de AlertaAtivo; envia as coordenadas e a chave interna', async () => {
    const { cliente, recebido } = await sapiFalsa((res) => res.json([{ ...ATIVO, expiraEm: 1 }]));
    expect(await cliente.alertasAtivos(37.74, -25.67)).toEqual([ATIVO]);
    expect(recebido).toMatchObject({ caminho: '/api/v1/alerts/active', consulta: { latitude: '37.74', longitude: '-25.67' } });
    expect(recebido.cabecalhos['x-internal-api-key']).toBe('chave-de-teste');
  });

  it('503 (Redis em baixo) ou resposta estranha: lança 503 METEO_INDISPONIVEL', async () => {
    const { cliente } = await sapiFalsa((res) => res.status(503).json({ codigo: 'SERVICO_INDISPONIVEL', mensagem: 'x' }));
    await expect(cliente.alertasAtivos(37.74, -25.67)).rejects.toMatchObject(INDISPONIVEL);
  });

  it('resposta que não é uma lista de alertas: 503 METEO_INDISPONIVEL', async () => {
    const { cliente } = await sapiFalsa((res) => res.json([{ titulo: 'sem alertId' }]));
    await expect(cliente.alertasAtivos(37.74, -25.67)).rejects.toMatchObject(INDISPONIVEL);
  });
});

describe('Weather SAPI: registarAlerta (POST /alerts, SUG-07)', () => {
  const bruto = { dados: Buffer.from('{"data":{}}'), tipo: 'application/json' };

  it('envia o corpo em bruto com a chave interna e devolve o AlertaAceite', async () => {
    const { recebido, cliente } = await sapiFalsa((res) => res.status(202).json({ alertId: 'a1', estado: 'aceite' }));
    await expect(cliente.registarAlerta(bruto)).resolves.toEqual({ alertId: 'a1', estado: 'aceite' });
    expect(recebido).toMatchObject({ metodo: 'POST', caminho: '/api/v1/alerts' });
    expect(recebido.cabecalhos['x-internal-api-key']).toBe('chave-de-teste');
    expect(recebido.cabecalhos['content-type']).toBe('application/json');
  });

  it('outra resposta que não 202: lança', async () => {
    const { cliente } = await sapiFalsa((res) => res.status(500).json({ codigo: 'ERRO_INTERNO', mensagem: 'x' }));
    await expect(cliente.registarAlerta(bruto)).rejects.toMatchObject({ estado: 503 });
  });
});

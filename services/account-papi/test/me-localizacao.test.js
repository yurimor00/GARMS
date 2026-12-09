// SCRUM-126 / SCRUM-103: PUT /me/location (SUG-05) da Account PAPI pela app inteira (supertest), com uma User SAPI
// e uma Weather SAPI falsas. Decisão «Só cidades com alertas» (contrato 2.0.4):
// latitude e longitude são sempre obrigatórias; grava-se a cidade com alertas mais próxima (até 30 km), com o nome
// e as coordenadas do local do alerta; mais longe, 422. É um PUT: a localização é substituída por inteiro.
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { criarLogger, servicoIndisponivel } from '@garms/common';
import { criarApp } from '../src/app.js';
import { userSapiFalsa, utilizador } from './utils.js';

const logger = criarLogger({ servico: 'account-papi', nivel: 'silent' });
const CHAVE = 'chave-de-teste';
const PONTA_DELGADA = { cidade: 'Ponta Delgada', pais: 'Portugal', latitude: 37.74, longitude: -25.67 };

/** Weather SAPI falsa: Ponta Delgada perto dos Açores (latitude 37–38), nada no resto. */
function weatherSapiFalsa() {
  return {
    cidadeMaisProxima: vi.fn(async (latitude) => (latitude >= 37 && latitude <= 38 ? PONTA_DELGADA : null)),
  };
}

function montar({
  userSapi = userSapiFalsa([utilizador(7, 'auth0|sara')]),
  weatherSapi = weatherSapiFalsa(),
  idUtilizador = '7',
} = {}) {
  const eventos = { publicarSemFalhar: vi.fn(async () => ({ eventId: 'e1' })) };
  const app = criarApp({ logger, chaveInterna: CHAVE, userSapi, weatherSapi, eventos });
  const pedir = (corpo) =>
    request(app)
      .put('/api/v1/me/location')
      .set('X-Internal-Api-Key', CHAVE)
      .set('X-User-Id', idUtilizador)
      .send(corpo);
  return { userSapi, weatherSapi, eventos, pedir };
}

describe('PUT /me/location (SUG-05, só cidades com alertas)', () => {
  it('GPS em Ponta Delgada: grava a cidade com as coordenadas do local do alerta, localizacaoAtiva = true', async () => {
    const { pedir, userSapi, weatherSapi } = montar();
    const res = await pedir({ localizacaoAtiva: true, latitude: 37.75123, longitude: -25.66321 });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ localizacaoAtiva: true, cidade: 'Ponta Delgada', latitude: 37.74, longitude: -25.67 });
    // A Weather SAPI recebe a posição já arredondada a 2 casas (NFR-05)
    expect(weatherSapi.cidadeMaisProxima).toHaveBeenCalledWith(37.75, -25.66);
    expect(await userSapi.obterPreferencias(7)).toMatchObject({
      localizacaoAtiva: true,
      cidade: 'Ponta Delgada',
      latitude: 37.74,
      longitude: -25.67,
    });
  });

  it('cidade escolhida na lista: grava o nome da Weather SAPI (não o que veio); só os quatro campos seguem', async () => {
    const { pedir, userSapi } = montar();
    const corpo = { localizacaoAtiva: false, cidade: ' ponta delgada ', latitude: 37.74, longitude: -25.67, notificacoesAtivas: true };
    const res = await pedir(corpo);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ localizacaoAtiva: false, cidade: 'Ponta Delgada', latitude: 37.74, longitude: -25.67 });
    expect(userSapi.chamadas).toEqual([
      ['alterarPreferencias', 7, { localizacaoAtiva: false, cidade: 'Ponta Delgada', latitude: 37.74, longitude: -25.67 }],
    ]);
  });

  it('fora das zonas com alertas (Lisboa): 422 no campo latitude, sem gravar nem publicar', async () => {
    const { pedir, userSapi, eventos } = montar();
    const res = await pedir({ localizacaoAtiva: true, latitude: 38.72, longitude: -9.14 });
    expect(res.status).toBe(422);
    expect(res.body).toEqual({
      codigo: 'VALIDACAO',
      mensagem: 'Há campos inválidos.',
      campos: [{ campo: 'latitude', erro: 'fora das zonas com alertas' }],
    });
    expect(userSapi.chamadas).toEqual([]);
    expect(eventos.publicarSemFalhar).not.toHaveBeenCalled();
  });

  it('cidade sem coordenadas (formulário antigo): 422, já não é aceite', async () => {
    const { pedir, weatherSapi } = montar();
    const res = await pedir({ localizacaoAtiva: false, cidade: 'Lisboa' });
    expect(res.status).toBe(422);
    expect(res.body.campos.map((c) => c.campo)).toEqual(['latitude', 'longitude']);
    expect(weatherSapi.cidadeMaisProxima).not.toHaveBeenCalled();
  });

  it('422 com o campo certo em cada pedido inválido, sem chamar a Weather SAPI nem a User SAPI', async () => {
    const casos = [
      [{}, ['localizacaoAtiva', 'latitude', 'longitude']],
      [{ localizacaoAtiva: 'sim', latitude: 37.74, longitude: -25.67 }, ['localizacaoAtiva']],
      [{ localizacaoAtiva: true }, ['latitude', 'longitude']],
      [{ localizacaoAtiva: true, latitude: 37.7 }, ['longitude']],
      [{ localizacaoAtiva: false, cidade: 'Lisboa', longitude: -9.1 }, ['latitude']],
      [{ localizacaoAtiva: false, cidade: '   ', latitude: 37.74, longitude: -25.67 }, ['cidade']],
      [{ localizacaoAtiva: false, cidade: 'a'.repeat(46), latitude: 37.74, longitude: -25.67 }, ['cidade']],
      [{ localizacaoAtiva: true, latitude: 91, longitude: -181 }, ['latitude', 'longitude']],
      [{ localizacaoAtiva: true, latitude: '37.7', longitude: -25.6 }, ['latitude']],
    ];
    const { pedir, userSapi, weatherSapi } = montar();
    for (const [corpo, esperados] of casos) {
      const res = await pedir(corpo);
      expect(res.status, JSON.stringify(corpo)).toBe(422);
      expect(res.body.codigo).toBe('VALIDACAO');
      expect(res.body.campos.map((c) => c.campo), JSON.stringify(corpo)).toEqual(esperados);
    }
    expect(weatherSapi.cidadeMaisProxima).not.toHaveBeenCalled();
    expect(userSapi.chamadas).toEqual([]);
  });

  it('404 NAO_ENCONTRADO se a conta já não existir, sem publicar o evento', async () => {
    const { pedir, eventos } = montar({ idUtilizador: '999' });
    const res = await pedir({ localizacaoAtiva: false, latitude: 37.74, longitude: -25.67 });
    expect(res.status).toBe(404);
    expect(res.body.codigo).toBe('NAO_ENCONTRADO');
    expect(eventos.publicarSemFalhar).not.toHaveBeenCalled();
  });

  it('503 se a User SAPI estiver em baixo, sem publicar o evento', async () => {
    const falha = async () => {
      throw servicoIndisponivel();
    };
    const { pedir, eventos } = montar({ userSapi: { alterarPreferencias: falha } });
    const res = await pedir({ localizacaoAtiva: false, latitude: 37.74, longitude: -25.67 });
    expect(res.status).toBe(503);
    expect(eventos.publicarSemFalhar).not.toHaveBeenCalled();
  });

  it('503 se a Weather SAPI estiver em baixo, sem gravar', async () => {
    const weatherSapi = {
      cidadeMaisProxima: async () => {
        throw servicoIndisponivel();
      },
    };
    const { pedir, userSapi } = montar({ weatherSapi });
    const res = await pedir({ localizacaoAtiva: true, latitude: 37.74, longitude: -25.67 });
    expect(res.status).toBe(503);
    expect(userSapi.chamadas).toEqual([]);
  });

  it('503 sem Weather SAPI configurada (WEATHER_SAPI_URL)', async () => {
    const { pedir, userSapi } = montar({ weatherSapi: null });
    const res = await pedir({ localizacaoAtiva: true, latitude: 37.74, longitude: -25.67 });
    expect(res.status).toBe(503);
    expect(res.body.codigo).toBe('SERVICO_INDISPONIVEL');
    expect(userSapi.chamadas).toEqual([]);
  });
});

describe('PUT /me/location: evento user.location.updated (Weather SAPI segue o local)', () => {
  it('publica o evento com o idUtilizador e a localização gravada (a do local do alerta)', async () => {
    const { pedir, eventos } = montar();
    await pedir({ localizacaoAtiva: true, latitude: 37.75123, longitude: -25.66321 });
    expect(eventos.publicarSemFalhar).toHaveBeenCalledWith('user.location.updated', {
      idUtilizador: 7,
      data: { localizacaoAtiva: true, cidade: 'Ponta Delgada', latitude: 37.74, longitude: -25.67 },
    });
  });

  it('se o RabbitMQ falhar (publicarSemFalhar devolve null), responde 200 na mesma', async () => {
    const { pedir, eventos } = montar();
    eventos.publicarSemFalhar.mockResolvedValueOnce(null);
    const res = await pedir({ localizacaoAtiva: false, latitude: 37.74, longitude: -25.67 });
    expect(res.status).toBe(200);
  });

  it('não publica nada se o pedido for inválido', async () => {
    const { pedir, eventos } = montar();
    await pedir({ localizacaoAtiva: true });
    expect(eventos.publicarSemFalhar).not.toHaveBeenCalled();
  });
});

// SCRUM-126: PUT /me/location (SUG-05) da Account PAPI pela app inteira (supertest), com uma User SAPI
// falsa em memória. Decisão «Localização guardada no Try again e cidade com coordenadas»:
// GPS (localizacaoAtiva = true) exige latitude e longitude; cidade escolhida (false) exige a cidade.
// É um PUT: a localização é substituída por inteiro (o que não vem fica a null).
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { criarLogger, servicoIndisponivel } from '@garms/common';
import { criarApp } from '../src/app.js';
import { userSapiFalsa, utilizador } from './utils.js';

const logger = criarLogger({ servico: 'account-papi', nivel: 'silent' });
const CHAVE = 'chave-de-teste';

function montar({ userSapi = userSapiFalsa([utilizador(7, 'auth0|sara')]), idUtilizador = '7' } = {}) {
  const eventos = { publicarSemFalhar: vi.fn(async () => ({ eventId: 'e1' })) };
  const app = criarApp({ logger, chaveInterna: CHAVE, userSapi, eventos });
  const pedir = (corpo) =>
    request(app)
      .put('/api/v1/me/location')
      .set('X-Internal-Api-Key', CHAVE)
      .set('X-User-Id', idUtilizador)
      .send(corpo);
  return { userSapi, eventos, pedir };
}

describe('PUT /me/location (SUG-05)', () => {
  it('GPS: 200 com a Localizacao, coordenadas arredondadas a 2 casas (NFR-05) e guardadas', async () => {
    const { pedir, userSapi } = montar();
    const res = await pedir({ localizacaoAtiva: true, latitude: 37.74123, longitude: -25.66789 });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ localizacaoAtiva: true, cidade: null, latitude: 37.74, longitude: -25.67 });
    expect(await userSapi.obterPreferencias(7)).toMatchObject({
      localizacaoAtiva: true,
      cidade: null,
      latitude: 37.74,
      longitude: -25.67,
    });
  });

  it('cidade escolhida: 200 com a cidade e as coordenadas do /locations; só os quatro campos seguem', async () => {
    const { pedir, userSapi } = montar();
    const corpo = { localizacaoAtiva: false, cidade: ' Ponta Delgada ', latitude: 37.74, longitude: -25.67, notificacoesAtivas: true };
    const res = await pedir(corpo);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ localizacaoAtiva: false, cidade: 'Ponta Delgada', latitude: 37.74, longitude: -25.67 });
    expect(userSapi.chamadas).toEqual([
      ['alterarPreferencias', 7, { localizacaoAtiva: false, cidade: 'Ponta Delgada', latitude: 37.74, longitude: -25.67 }],
    ]);
  });

  it('cidade sem coordenadas é aceite (fica gravada; a Weather SAPI só não a segue)', async () => {
    const res = await montar().pedir({ localizacaoAtiva: false, cidade: 'Lisboa' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ localizacaoAtiva: false, cidade: 'Lisboa', latitude: null, longitude: null });
  });

  it('é um PUT: passar do GPS para uma cidade sem coordenadas apaga as coordenadas antigas', async () => {
    const { pedir, userSapi } = montar();
    await pedir({ localizacaoAtiva: true, latitude: 38.72, longitude: -9.14 });
    await pedir({ localizacaoAtiva: false, cidade: 'Porto' });
    expect(await userSapi.obterPreferencias(7)).toMatchObject({ cidade: 'Porto', latitude: null, longitude: null });
  });

  it('422 com o campo certo em cada pedido inválido, sem chamar a User SAPI', async () => {
    const casos = [
      [{}, ['localizacaoAtiva']],
      [{ localizacaoAtiva: 'sim', cidade: 'Lisboa' }, ['localizacaoAtiva']],
      [{ localizacaoAtiva: true }, ['latitude', 'longitude']],
      [{ localizacaoAtiva: true, latitude: 37.7 }, ['longitude']],
      [{ localizacaoAtiva: false }, ['cidade']],
      [{ localizacaoAtiva: false, cidade: '   ' }, ['cidade']],
      [{ localizacaoAtiva: false, cidade: 'a'.repeat(46) }, ['cidade']],
      [{ localizacaoAtiva: false, cidade: 'Lisboa', longitude: -9.1 }, ['latitude']],
      [{ localizacaoAtiva: true, latitude: 91, longitude: -181 }, ['latitude', 'longitude']],
      [{ localizacaoAtiva: true, latitude: '37.7', longitude: -25.6 }, ['latitude']],
    ];
    const { pedir, userSapi } = montar();
    for (const [corpo, esperados] of casos) {
      const res = await pedir(corpo);
      expect(res.status, JSON.stringify(corpo)).toBe(422);
      expect(res.body.codigo).toBe('VALIDACAO');
      expect(res.body.campos.map((c) => c.campo), JSON.stringify(corpo)).toEqual(esperados);
    }
    expect(userSapi.chamadas).toEqual([]);
  });

  it('404 NAO_ENCONTRADO se a conta já não existir, sem publicar o evento', async () => {
    const { pedir, eventos } = montar({ idUtilizador: '999' });
    const res = await pedir({ localizacaoAtiva: false, cidade: 'Lisboa' });
    expect(res.status).toBe(404);
    expect(res.body.codigo).toBe('NAO_ENCONTRADO');
    expect(eventos.publicarSemFalhar).not.toHaveBeenCalled();
  });

  it('503 se a User SAPI estiver em baixo, sem publicar o evento', async () => {
    const falha = async () => {
      throw servicoIndisponivel();
    };
    const { pedir, eventos } = montar({ userSapi: { alterarPreferencias: falha } });
    const res = await pedir({ localizacaoAtiva: false, cidade: 'Lisboa' });
    expect(res.status).toBe(503);
    expect(eventos.publicarSemFalhar).not.toHaveBeenCalled();
  });
});

describe('PUT /me/location: evento user.location.updated (Weather SAPI segue o local)', () => {
  it('publica o evento com o idUtilizador e a localização guardada (coordenadas arredondadas)', async () => {
    const { pedir, eventos } = montar();
    await pedir({ localizacaoAtiva: true, latitude: 37.74123, longitude: -25.66789 });
    expect(eventos.publicarSemFalhar).toHaveBeenCalledWith('user.location.updated', {
      idUtilizador: 7,
      data: { localizacaoAtiva: true, cidade: null, latitude: 37.74, longitude: -25.67 },
    });
  });

  it('se o RabbitMQ falhar (publicarSemFalhar devolve null), responde 200 na mesma', async () => {
    const { pedir, eventos } = montar();
    eventos.publicarSemFalhar.mockResolvedValueOnce(null);
    const res = await pedir({ localizacaoAtiva: false, cidade: 'Lisboa' });
    expect(res.status).toBe(200);
  });

  it('não publica nada se o pedido for inválido', async () => {
    const { pedir, eventos } = montar();
    await pedir({ localizacaoAtiva: true });
    expect(eventos.publicarSemFalhar).not.toHaveBeenCalled();
  });
});


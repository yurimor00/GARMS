// Rota POST /api/v1/wear-logs (SCRUM-33 / HIS-01) pela app inteira (supertest), com a Wardrobe PAPI, a
// Weather SAPI e a Account PAPI falsas. A autenticação falsa põe o idUtilizador no pedido, como a verdadeira.
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { ErroApi, criarLogger, servicoIndisponivel, validacao } from '@garms/common';
import { criarApp } from '../src/app.js';
import { hojeUtc, rotasRegistosUso } from '../src/rotas/registosUso.js';

const PREVISAO = {
  temperatura: 17.5,
  estado: 'chuva',
  min: 14,
  max: 19,
  chuva: 70,
  atualizadoEm: '2026-12-09T08:00:00Z',
};

function montar(metodos = {}) {
  const wardrobePapi = { registarUso: vi.fn(async () => ({ idRegistoUso: 130 })), ...metodos.wardrobePapi };
  const weatherSapi = { obterPrevisao: vi.fn(async () => PREVISAO), ...metodos.weatherSapi };
  const accountPapi = {
    obterPreferencias: vi.fn(async () => ({ cidade: 'Ponta Delgada', latitude: null, longitude: null })),
    ...metodos.accountPapi,
  };
  const cache = { apagar: vi.fn(async () => {}) };
  const autenticado = (req, _res, next) => {
    req.idUtilizador = 7;
    req.auth = { payload: { sub: 'auth0|teste' } };
    next();
  };
  const app = criarApp({
    logger: criarLogger({ servico: 'eapi', nivel: 'silent' }),
    autenticar: [autenticado],
    rotas: [rotasRegistosUso({ wardrobePapi, weatherSapi, accountPapi, cache })],
  });
  const enviar = (corpo) => request(app).post('/api/v1/wear-logs').send(corpo);
  return { enviar, wardrobePapi, weatherSapi, accountPapi };
}

describe('HIS-01 POST /api/v1/wear-logs', () => {
  it('data de hoje: 201 { idRegistoUso } e envia o tempo de hoje à Wardrobe PAPI, em nome do utilizador do token', async () => {
    const { enviar, wardrobePapi, weatherSapi } = montar();
    const res = await enviar({ idConjunto: 9, dataUso: hojeUtc() });

    expect(res.status).toBe(201);
    expect(res.body).toEqual({ idRegistoUso: 130 });
    expect(weatherSapi.obterPrevisao).toHaveBeenCalledWith({ cidade: 'Ponta Delgada' });
    expect(wardrobePapi.registarUso).toHaveBeenCalledWith(7, {
      idConjunto: 9,
      dataUso: hojeUtc(),
      condicaoMeteo: 'chuva',
      temperatura: 17.5,
    });
  });

  it('sem dataUso (hoje por omissão): também junta o tempo, e a Wardrobe PAPI põe a data', async () => {
    const { enviar, wardrobePapi } = montar();
    const res = await enviar({ idConjunto: 9 });

    expect(res.status).toBe(201);
    expect(wardrobePapi.registarUso).toHaveBeenCalledWith(7, { idConjunto: 9, condicaoMeteo: 'chuva', temperatura: 17.5 });
  });

  it('data passada: não pede o tempo e regista sem ele', async () => {
    const { enviar, wardrobePapi, weatherSapi } = montar();
    const res = await enviar({ idConjunto: 9, dataUso: '2026-12-01' });

    expect(res.status).toBe(201);
    expect(weatherSapi.obterPrevisao).not.toHaveBeenCalled();
    expect(wardrobePapi.registarUso).toHaveBeenCalledWith(7, {
      idConjunto: 9,
      dataUso: '2026-12-01',
      condicaoMeteo: null,
      temperatura: null,
    });
  });

  it('se o tempo falhar (serviço em baixo ou sem localização), regista na mesma, sem tempo', async () => {
    const { enviar, wardrobePapi } = montar({
      weatherSapi: {
        obterPrevisao: vi.fn(async () => {
          throw new ErroApi(503, 'METEO_INDISPONIVEL', 'Serviço meteorológico indisponível');
        }),
      },
    });
    const res = await enviar({ idConjunto: 9, dataUso: hojeUtc() });

    expect(res.status).toBe(201);
    expect(wardrobePapi.registarUso).toHaveBeenCalledWith(7, {
      idConjunto: 9,
      dataUso: hojeUtc(),
      condicaoMeteo: null,
      temperatura: null,
    });
  });

  it('404 da Wardrobe PAPI (conjunto de outra pessoa ou inexistente) chega à app', async () => {
    const { enviar } = montar({
      wardrobePapi: {
        registarUso: vi.fn(async () => {
          throw new ErroApi(404, 'NAO_ENCONTRADO', 'Conjunto não encontrado.');
        }),
      },
    });
    const res = await enviar({ idConjunto: 999, dataUso: '2026-12-01' });
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ codigo: 'NAO_ENCONTRADO', mensagem: 'Conjunto não encontrado.' });
  });

  it('422 da Wardrobe PAPI (data futura) chega à app com os campos', async () => {
    const { enviar } = montar({
      wardrobePapi: {
        registarUso: vi.fn(async () => {
          throw validacao([{ campo: 'dataUso', erro: 'não pode ser uma data futura' }]);
        }),
      },
    });
    const res = await enviar({ idConjunto: 9, dataUso: '2999-01-01' });
    expect(res.status).toBe(422);
    expect(res.body.campos).toEqual([{ campo: 'dataUso', erro: 'não pode ser uma data futura' }]);
  });

  it('503 se a Wardrobe PAPI não responder', async () => {
    const { enviar } = montar({
      wardrobePapi: {
        registarUso: vi.fn(async () => {
          throw servicoIndisponivel();
        }),
      },
    });
    const res = await enviar({ idConjunto: 9, dataUso: '2026-12-01' });
    expect(res.status).toBe(503);
  });
});
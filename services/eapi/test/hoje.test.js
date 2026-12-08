// SCRUM-128: GET /today (SUG-01) pela app inteira (supertest), com a Weather SAPI e a Account PAPI falsas.
// Decisão «Today sem Recommendation Service»: cada parte falha sozinha (regra 7); sugestao = null e
// proximosEventos = [] enquanto não houver Recommendation Service nem Planner PAPI.
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { ErroApi, criarLogger, servicoIndisponivel } from '@garms/common';
import { criarApp } from '../src/app.js';
import { rotasHoje } from '../src/rotas/hoje.js';

const PREVISAO = { temperatura: 17.5, estado: 'chuva', min: 14, max: 19, chuva: 70, atualizadoEm: '2026-12-08T08:00:00Z' };
const PREFS = { estilos: [], localizacaoAtiva: true, cidade: null, latitude: 37.74, longitude: -25.67, notificacoesAtivas: false };

const falha = (erro) =>
  vi.fn(async () => {
    throw erro;
  });
const meteoEmBaixo = () => {
  const erro = new ErroApi(503, 'METEO_INDISPONIVEL', 'Serviço meteorológico indisponível.');
  erro.causa = 'weather-sapi: sem resposta em 10000 ms';
  return erro;
};

function montar({ weatherSapi: w = {}, accountPapi: a = {} } = {}) {
  const weatherSapi = { obterPrevisao: vi.fn(async () => PREVISAO), ...w };
  const accountPapi = { obterPreferencias: vi.fn(async () => PREFS), ...a };
  const cache = { apagar: vi.fn(async () => {}) };
  const autenticado = (req, _res, next) => {
    req.auth = { payload: { sub: 'auth0|teste1' } };
    req.idUtilizador = 7;
    next();
  };
  const logger = criarLogger({ servico: 'eapi', nivel: 'silent' });
  const app = criarApp({ logger, autenticar: [autenticado], rotas: [rotasHoje({ weatherSapi, accountPapi, cache })] });
  return { app, weatherSapi, accountPapi, cache };
}

describe('GET /api/v1/today (SUG-01)', () => {
  it('sem parâmetros: tempo da localização guardada, sugestao null e proximosEventos vazio', async () => {
    const { app, weatherSapi, accountPapi } = montar();
    const res = await request(app).get('/api/v1/today');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ meteorologia: PREVISAO, sugestao: null, proximosEventos: [] });
    expect(accountPapi.obterPreferencias).toHaveBeenCalledWith(7);
    expect(weatherSapi.obterPrevisao).toHaveBeenCalledWith({ latitude: 37.74, longitude: -25.67 });
  });

  it('com latitude e longitude: usa-as, sem ler as preferências', async () => {
    const { app, weatherSapi, accountPapi } = montar();
    await request(app).get('/api/v1/today?latitude=38.72&longitude=-9.14');
    expect(weatherSapi.obterPrevisao).toHaveBeenCalledWith({ latitude: '38.72', longitude: '-9.14', cidade: undefined });
    expect(accountPapi.obterPreferencias).not.toHaveBeenCalled();
  });

  it('com a cidade: pede a previsão para a cidade', async () => {
    const { app, weatherSapi } = montar();
    await request(app).get('/api/v1/today?cidade=Lisboa');
    expect(weatherSapi.obterPrevisao).toHaveBeenCalledWith({ latitude: undefined, longitude: undefined, cidade: 'Lisboa' });
  });

  it('serviço do tempo indisponível (503 ou timeout): 200 com meteorologia null', async () => {
    const { app } = montar({ weatherSapi: { obterPrevisao: falha(meteoEmBaixo()) } });
    const res = await request(app).get('/api/v1/today');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ meteorologia: null, sugestao: null, proximosEventos: [] });
  });

  it('sem nada guardado: 422 SEM_LOCALIZACAO («Escolher cidade»), sem chamar a Weather SAPI', async () => {
    const prefs = { ...PREFS, localizacaoAtiva: false, latitude: null, longitude: null };
    const { app, weatherSapi } = montar({ accountPapi: { obterPreferencias: vi.fn(async () => prefs) } });
    const res = await request(app).get('/api/v1/today');
    expect(res.status).toBe(422);
    expect(res.body.codigo).toBe('SEM_LOCALIZACAO');
    expect(weatherSapi.obterPrevisao).not.toHaveBeenCalled();
  });

  it('cidade não encontrada ou coordenadas inválidas: o 422 da Weather SAPI passa (não é meteorologia null)', async () => {
    const campos = [{ campo: 'latitude', erro: 'tem de ser um número entre -90 e 90' }];
    const erro = new ErroApi(422, 'VALIDACAO', 'Há campos inválidos.', campos);
    const { app } = montar({ weatherSapi: { obterPrevisao: falha(erro) } });
    const res = await request(app).get('/api/v1/today?latitude=91&longitude=0');
    expect(res.status).toBe(422);
    expect(res.body).toEqual({ codigo: 'VALIDACAO', mensagem: 'Há campos inválidos.', campos });
  });

  it('a conta já não existe: limpa a cache e responde 401', async () => {
    const { app, cache } = montar({ accountPapi: { obterPreferencias: vi.fn(async () => null) } });
    const res = await request(app).get('/api/v1/today');
    expect(res.status).toBe(401);
    expect(cache.apagar).toHaveBeenCalledWith('auth0|teste1');
  });

  it('Account PAPI em baixo: 503 SERVICO_INDISPONIVEL (sem localização não há onde procurar o tempo)', async () => {
    const { app, weatherSapi } = montar({ accountPapi: { obterPreferencias: falha(servicoIndisponivel()) } });
    const res = await request(app).get('/api/v1/today');
    expect(res.status).toBe(503);
    expect(res.body.codigo).toBe('SERVICO_INDISPONIVEL');
    expect(weatherSapi.obterPrevisao).not.toHaveBeenCalled();
  });

  it('erro inesperado da Weather SAPI (não 503): não é escondido como meteorologia null', async () => {
    const { app } = montar({ weatherSapi: { obterPrevisao: falha(new Error('bug')) } });
    const res = await request(app).get('/api/v1/today');
    expect(res.status).toBe(500);
  });
});

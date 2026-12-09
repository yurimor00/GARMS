// SCRUM-103 (SUG-06): WebSocket /ws na EAPI. Token no handshake (Auth0 falso com JWKS local), sala por
// utilizador e filtro do weather:alert (notificações ligadas e mesma zona).
import { createServer } from 'node:http';
import { io as ligarCliente } from 'socket.io-client';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { criarLogger } from '@garms/common';
import { criarVerificadorToken } from '../src/auth.js';
import { CAMINHO_WS, EVENTO_ALERTA, chaveLocal, criarTempoReal, deveReceber, mensagemAlerta } from '../src/tempoReal.js';
import { AUDIENCE, DOMINIO, criarAuth0Falso } from './auth.helpers.js';

const logger = criarLogger({ servico: 'eapi', nivel: 'silent' });
const PONTA_DELGADA = '37.74,-25.67';
const ALERTA = {
  eventId: 'e-1',
  type: 'weather.alert',
  idUtilizador: null,
  data: {
    alertId: 'a1',
    locationKey: PONTA_DELGADA,
    fase: 'START',
    titulo: 'Chuva forte',
    descricao: 'Chuva forte prevista.',
    inicio: '2026-12-09T10:00:00.000Z',
    fim: null,
  },
};
const IDS = { 'auth0|ana': 1, 'auth0|rui': 2, 'auth0|eva': 3 };

let auth0;
beforeAll(async () => {
  auth0 = await criarAuth0Falso();
});
afterAll(() => auth0.fechar());

let ativo;
afterEach(async () => {
  for (const c of ativo?.clientes ?? []) c.disconnect();
  await ativo?.tempoReal.fechar();
  ativo = undefined;
});

/**
 * EAPI só com o /ws, num servidor HTTP local. `preferencias[id]` responde ao obterPreferencias; `ativos` é o que a
 * Weather SAPI devolve no GET /alerts/active (um Error faz falhar).
 */
async function montar(preferencias = {}, ativos = []) {
  const servidorHttp = createServer();
  const accountPapi = {
    obterPreferencias: vi.fn(async (id) => {
      const p = preferencias[id];
      if (p instanceof Error) throw p;
      return p ?? null;
    }),
  };
  const weatherSapi = {
    alertasAtivos: vi.fn(async () => {
      if (ativos instanceof Error) throw ativos;
      return ativos;
    }),
  };
  const tempoReal = criarTempoReal({
    servidorHttp,
    verificarToken: criarVerificadorToken({ dominio: DOMINIO, audience: AUDIENCE, jwksUri: auth0.jwksUri }),
    resolverId: async (payload) => IDS[payload.sub],
    accountPapi,
    weatherSapi,
    logger,
  });
  await new Promise((resolve) => servidorHttp.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${servidorHttp.address().port}`;
  ativo = { tempoReal, clientes: [] };

  /**
   * Liga um cliente como a app (só websocket). Resolve com o socket ligado, ou rejeita com o erro do handshake.
   * `cliente.desdeOInicio` junta os weather:alert recebidos desde antes de ligar (os alertas ativos chegam logo).
   */
  function ligar(token) {
    const cliente = ligarCliente(url, { path: CAMINHO_WS, transports: ['websocket'], auth: { token }, reconnection: false });
    cliente.desdeOInicio = [];
    cliente.on(EVENTO_ALERTA, (m) => cliente.desdeOInicio.push(m));
    ativo.clientes.push(cliente);
    return new Promise((resolve, reject) => {
      cliente.on('connect', () => resolve(cliente));
      cliente.on('connect_error', reject);
    });
  }
  return { tempoReal, accountPapi, weatherSapi, ligar };
}

/** Recolhe os weather:alert que o cliente recebe. */
function ouvir(cliente) {
  const recebidos = [];
  cliente.on(EVENTO_ALERTA, (m) => recebidos.push(m));
  return recebidos;
}
const esperar = (ms = 150) => new Promise((r) => setTimeout(r, ms));
const ligadoEm = (lat, lon) => ({ notificacoesAtivas: true, latitude: lat, longitude: lon });

describe('chaveLocal e deveReceber', () => {
  it('arredonda a 2 casas como a Weather SAPI', () => {
    expect(chaveLocal(37.7412, -25.6756)).toBe('37.74,-25.68');
    expect(chaveLocal(null, null)).toBeNull();
  });

  it('só com notificações ligadas e na mesma zona', () => {
    expect(deveReceber(ligadoEm(37.7449, -25.6701), PONTA_DELGADA)).toBe(true);
    expect(deveReceber({ ...ligadoEm(37.74, -25.67), notificacoesAtivas: false }, PONTA_DELGADA)).toBe(false);
    expect(deveReceber(ligadoEm(38.72, -9.14), PONTA_DELGADA)).toBe(false);
    expect(deveReceber({ notificacoesAtivas: true, cidade: 'Ponta Delgada', latitude: null, longitude: null }, PONTA_DELGADA)).toBe(false);
    expect(deveReceber(null, PONTA_DELGADA)).toBe(false);
  });

  it('a mensagem para a app não leva o locationKey', () => {
    expect(mensagemAlerta(ALERTA.data)).toEqual({
      alertId: 'a1',
      fase: 'START',
      titulo: 'Chuva forte',
      descricao: 'Chuva forte prevista.',
      inicio: '2026-12-09T10:00:00.000Z',
      fim: null,
    });
  });
});

describe('/ws: handshake (SUG-06)', () => {
  it('token válido: liga', async () => {
    const { ligar } = await montar();
    const cliente = await ligar(await auth0.token({ sub: 'auth0|ana' }));
    expect(cliente.connected).toBe(true);
  });

  it.each([
    ['sem token', async () => undefined],
    ['token de outra chave', () => auth0.token({ sub: 'auth0|ana' }, { chave: 'outra' })],
    ['outra audience', () => auth0.token({ sub: 'auth0|ana' }, { audience: 'https://outra' })],
    ['expirado', () => auth0.token({ sub: 'auth0|ana' }, { expiraEm: Math.floor(Date.now() / 1000) - 60 })],
  ])('%s: recusado com NAO_AUTENTICADO', async (_caso, fazerToken) => {
    const { ligar } = await montar();
    const erro = await ligar(await fazerToken()).catch((e) => e);
    expect(erro).toBeInstanceOf(Error);
    expect(erro.data).toEqual({ codigo: 'NAO_AUTENTICADO' });
  });

  it('sem conseguir obter as chaves do Auth0: 503 SERVICO_INDISPONIVEL (não é culpa do token)', async () => {
    const verificar = criarVerificadorToken({ dominio: DOMINIO, audience: AUDIENCE, jwksUri: 'http://127.0.0.1:9/jwks.json' });
    await expect(verificar(await auth0.token())).rejects.toMatchObject({ estado: 503, codigo: 'SERVICO_INDISPONIVEL' });
  });
});

describe('/ws: weather:alert', () => {
  it('só recebe quem tem notificações ligadas e está na zona do alerta', async () => {
    const { tempoReal, ligar } = await montar({
      1: ligadoEm(37.74, -25.67), // Ana: recebe
      2: { ...ligadoEm(37.74, -25.67), notificacoesAtivas: false }, // Rui: notificações desligadas
      3: ligadoEm(38.72, -9.14), // Eva: Lisboa
    });
    const ana = ouvir(await ligar(await auth0.token({ sub: 'auth0|ana' })));
    const rui = ouvir(await ligar(await auth0.token({ sub: 'auth0|rui' })));
    const eva = ouvir(await ligar(await auth0.token({ sub: 'auth0|eva' })));

    await expect(tempoReal.tratarAlerta(ALERTA)).resolves.toBe(1);
    await esperar();
    expect(ana).toEqual([mensagemAlerta(ALERTA.data)]);
    expect(rui).toEqual([]);
    expect(eva).toEqual([]);
  });

  it('a mesma pessoa em dois separadores: preferências pedidas uma vez, aviso nos dois', async () => {
    const { tempoReal, accountPapi, ligar } = await montar({ 1: ligadoEm(37.74, -25.67) });
    const token = await auth0.token({ sub: 'auth0|ana' });
    const primeiro = ouvir(await ligar(token));
    const segundo = ouvir(await ligar(token));
    await esperar();
    accountPapi.obterPreferencias.mockClear(); // as de cada ligação (alertas ativos ao ligar)

    await tempoReal.tratarAlerta(ALERTA);
    await esperar();
    expect(accountPapi.obterPreferencias).toHaveBeenCalledTimes(1);
    expect(primeiro).toHaveLength(1);
    expect(segundo).toHaveLength(1);
  });

  it('END também é enviado (a app tira o aviso com esse alertId)', async () => {
    const { tempoReal, ligar } = await montar({ 1: ligadoEm(37.74, -25.67) });
    const ana = ouvir(await ligar(await auth0.token({ sub: 'auth0|ana' })));
    await tempoReal.tratarAlerta({ ...ALERTA, data: { ...ALERTA.data, fase: 'END' } });
    await esperar();
    expect(ana).toMatchObject([{ alertId: 'a1', fase: 'END' }]);
  });

  it('Account PAPI falha para uma pessoa: essa não recebe, as outras sim, e não lança', async () => {
    const { tempoReal, ligar } = await montar({ 1: new Error('Account PAPI em baixo'), 2: ligadoEm(37.74, -25.67) });
    const ana = ouvir(await ligar(await auth0.token({ sub: 'auth0|ana' })));
    const rui = ouvir(await ligar(await auth0.token({ sub: 'auth0|rui' })));
    await expect(tempoReal.tratarAlerta(ALERTA)).resolves.toBe(1);
    await esperar();
    expect(ana).toEqual([]);
    expect(rui).toHaveLength(1);
  });

  it('weather.alert sem locationKey: ignorado sem pedir preferências', async () => {
    const { tempoReal, accountPapi, ligar } = await montar({ 1: ligadoEm(37.74, -25.67) });
    await ligar(await auth0.token({ sub: 'auth0|ana' }));
    await esperar();
    accountPapi.obterPreferencias.mockClear();
    await expect(tempoReal.tratarAlerta({ ...ALERTA, data: { alertId: 'a1' } })).resolves.toBe(0);
    expect(accountPapi.obterPreferencias).not.toHaveBeenCalled();
  });

  it('sem ninguém ligado: nada a fazer', async () => {
    const { tempoReal, accountPapi } = await montar({ 1: ligadoEm(37.74, -25.67) });
    await expect(tempoReal.tratarAlerta(ALERTA)).resolves.toBe(0);
    expect(accountPapi.obterPreferencias).not.toHaveBeenCalled();
  });
});

// Decisão «Alertas ativos guardados no Redis»: ao ligar, os alertas ainda ativos no local da pessoa
describe('/ws: alertas ativos ao ligar', () => {
  const ATIVO = mensagemAlerta(ALERTA.data);

  it('com notificações e localização: recebe logo os alertas ativos do seu local', async () => {
    const { weatherSapi, ligar } = await montar({ 1: ligadoEm(37.74, -25.67) }, [ATIVO]);
    const ana = await ligar(await auth0.token({ sub: 'auth0|ana' }));
    await esperar();
    expect(weatherSapi.alertasAtivos).toHaveBeenCalledWith(37.74, -25.67);
    expect(ana.desdeOInicio).toEqual([ATIVO]);
  });

  it('só essa ligação recebe: as outras pessoas não', async () => {
    const { ligar } = await montar({ 1: ligadoEm(37.74, -25.67), 2: ligadoEm(37.74, -25.67) }, [ATIVO]);
    const rui = await ligar(await auth0.token({ sub: 'auth0|rui' }));
    await esperar();
    rui.desdeOInicio.length = 0;
    await ligar(await auth0.token({ sub: 'auth0|ana' }));
    await esperar();
    expect(rui.desdeOInicio).toEqual([]);
  });

  it('notificações desligadas ou sem localização: não pergunta à Weather SAPI', async () => {
    const { weatherSapi, ligar } = await montar(
      { 1: { ...ligadoEm(37.74, -25.67), notificacoesAtivas: false }, 2: { notificacoesAtivas: true, latitude: null, longitude: null } },
      [ATIVO],
    );
    const ana = await ligar(await auth0.token({ sub: 'auth0|ana' }));
    const rui = await ligar(await auth0.token({ sub: 'auth0|rui' }));
    await esperar();
    expect(weatherSapi.alertasAtivos).not.toHaveBeenCalled();
    expect(ana.desdeOInicio).toEqual([]);
    expect(rui.desdeOInicio).toEqual([]);
  });

  it('Weather SAPI ou Account PAPI em baixo: a ligação continua, só sem os alertas', async () => {
    const semMeteo = await montar({ 1: ligadoEm(37.74, -25.67) }, new Error('Weather SAPI em baixo'));
    const ana = await semMeteo.ligar(await auth0.token({ sub: 'auth0|ana' }));
    await esperar();
    expect(ana.connected).toBe(true);
    expect(ana.desdeOInicio).toEqual([]);

    // Um alerta novo continua a chegar
    await semMeteo.tempoReal.tratarAlerta(ALERTA);
    await esperar();
    expect(ana.desdeOInicio).toHaveLength(1);
  });

  it('Account PAPI em baixo ao ligar: liga na mesma', async () => {
    const { weatherSapi, ligar } = await montar({ 1: new Error('Account PAPI em baixo') }, [ATIVO]);
    const ana = await ligar(await auth0.token({ sub: 'auth0|ana' }));
    await esperar();
    expect(ana.connected).toBe(true);
    expect(weatherSapi.alertasAtivos).not.toHaveBeenCalled();
  });
});

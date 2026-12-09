// SCRUM-103 (SUG-07): tradução do alerta do Tomorrow.io, repetidos no Redis e falhas (Redis, RabbitMQ).
import { describe, expect, it, vi } from 'vitest';
import { criarLogger } from '@garms/common';
import {
  TTL_ATIVO_SEM_FIM_S,
  TTL_REPETIDOS_S,
  chaveAtivos,
  criarServicoAlertas,
  lerAlertaTomorrow,
  lerLocaisTomorrow,
} from '../src/alertas.js';
import { eventosFalsos, redisFalso } from './falsos.js';

const logger = criarLogger({ servico: 'weather-sapi', nivel: 'silent' });
const LOCAIS = new Map([['garms-ponta-delgada', '37.74,-25.67']]);

function alerta({ tipo = 'START', inicio = '2026-12-09T10:00:00.000Z', fim, locais } = {}) {
  return {
    data: {
      alert: { id: 'a1', name: 'Chuva forte (simulado)' },
      insight: { id: 'heavy-rain' },
      locations: locais ?? [{ id: 'garms-ponta-delgada' }],
      notification: { type: tipo, title: 'Chuva forte', description: 'Chuva forte prevista em Ponta Delgada.' },
      event: { ...(inicio ? { startTime: inicio } : {}), ...(fim ? { endTime: fim } : {}), eventValues: {} },
    },
  };
}

function montar() {
  const redis = redisFalso();
  const eventos = eventosFalsos();
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { redis, eventos, log, alertas: criarServicoAlertas({ locais: LOCAIS, redis, eventos, logger: log }) };
}

describe('lerLocaisTomorrow (TOMORROW_LOCAIS)', () => {
  it('lê um ou vários locais e arredonda a 2 casas', () => {
    expect(lerLocaisTomorrow('garms-ponta-delgada=37.74,-25.67')).toEqual(LOCAIS);
    expect(lerLocaisTomorrow(' a=37.7412,-25.6756 ; b=38.72,-9.14 ')).toEqual(
      new Map([['a', '37.74,-25.68'], ['b', '38.72,-9.14']]),
    );
  });

  it('vazio ou em falta: nenhum local', () => {
    expect(lerLocaisTomorrow(undefined).size).toBe(0);
    expect(lerLocaisTomorrow('').size).toBe(0);
  });

  it.each(['sem-coordenadas', '=37.74,-25.67', 'a=200,0', 'a=37.74'])('"%s" → erro no arranque', (texto) => {
    expect(() => lerLocaisTomorrow(texto)).toThrow(/TOMORROW_LOCAIS inválido/);
  });
});

describe('lerAlertaTomorrow', () => {
  it('traduz os campos do Tomorrow.io para os do GARMS', () => {
    expect(lerAlertaTomorrow(alerta({ fim: '2026-12-09T14:00:00.000Z' }))).toEqual({
      alertId: 'a1',
      fase: 'START',
      titulo: 'Chuva forte',
      descricao: 'Chuva forte prevista em Ponta Delgada.',
      inicio: '2026-12-09T10:00:00.000Z',
      fim: '2026-12-09T14:00:00.000Z',
      idsLocais: ['garms-ponta-delgada'],
    });
  });

  it('fase em minúsculas é aceite; sem título usa o nome do alerta; datas inválidas ficam null', () => {
    const corpo = alerta({ tipo: 'end', inicio: 'ontem' });
    delete corpo.data.notification.title;
    expect(lerAlertaTomorrow(corpo)).toMatchObject({ fase: 'END', titulo: 'Chuva forte (simulado)', inicio: null, fim: null });
  });

  it('fase desconhecida: 422', () => {
    expect(() => lerAlertaTomorrow(alerta({ tipo: 'OUTRA' }))).toThrow(expect.objectContaining({ estado: 422 }));
  });
});

describe('criarServicoAlertas.registar', () => {
  it('publica weather.alert com idUtilizador null e os campos do evento; alertId = alert.id', async () => {
    const { alertas, eventos, redis } = montar();
    await expect(alertas.registar(alerta())).resolves.toEqual({ alertId: 'a1', estado: 'aceite' });
    expect(eventos.publicar).toHaveBeenCalledWith('weather.alert', {
      idUtilizador: null,
      data: {
        alertId: 'a1',
        locationKey: '37.74,-25.67',
        fase: 'START',
        titulo: 'Chuva forte',
        descricao: 'Chuva forte prevista em Ponta Delgada.',
        inicio: '2026-12-09T10:00:00.000Z',
        fim: null,
      },
    });
    const [chave] = [...redis.valores.keys()];
    expect(chave).toBe('meteo:alerta:a1|2026-12-09T10:00:00.000Z|START|37.74,-25.67');
    expect(redis.ttls.get(chave)).toBe(TTL_REPETIDOS_S);
  });

  it('repetido (mesmo alerta, mesma fase e início): repetido_ignorado, sem segundo evento', async () => {
    const { alertas, eventos } = montar();
    await alertas.registar(alerta());
    await expect(alertas.registar(alerta())).resolves.toEqual({ alertId: 'a1', estado: 'repetido_ignorado' });
    expect(eventos.publicar).toHaveBeenCalledTimes(1);
  });

  it('START e depois END do mesmo alerta: os dois publicados, com o mesmo alertId', async () => {
    const { alertas, eventos } = montar();
    await alertas.registar(alerta());
    await alertas.registar(alerta({ tipo: 'END', inicio: null, fim: '2026-12-09T14:00:00.000Z' }));
    expect(eventos.publicar).toHaveBeenCalledTimes(2);
    expect(eventos.publicar.mock.calls.map(([, e]) => [e.data.alertId, e.data.fase])).toEqual([
      ['a1', 'START'],
      ['a1', 'END'],
    ]);
  });

  it('Redis em baixo: publica na mesma (melhor repetido do que perdido) e regista um warn', async () => {
    const { alertas, eventos, redis, log } = montar();
    redis.falhar = true;
    await expect(alertas.registar(alerta())).resolves.toEqual({ alertId: 'a1', estado: 'aceite' });
    await alertas.registar(alerta());
    expect(eventos.publicar).toHaveBeenCalledTimes(2);
    expect(log.warn).toHaveBeenCalled();
  });

  it('local desconhecido: local_desconhecido, warn e nenhum evento', async () => {
    const { alertas, eventos, log } = montar();
    await expect(alertas.registar(alerta({ locais: [{ id: 'outro' }] }))).resolves.toEqual({
      alertId: 'a1',
      estado: 'local_desconhecido',
    });
    expect(eventos.publicar).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalled();
  });

  it('vários locais: só os conhecidos', async () => {
    const { alertas, eventos } = montar();
    await alertas.registar(alerta({ locais: [{ id: 'outro' }, { id: 'garms-ponta-delgada' }] }));
    expect(eventos.publicar).toHaveBeenCalledTimes(1);
  });

  it('RabbitMQ em baixo: 503 e esquece a chave, para a próxima tentativa publicar', async () => {
    const { alertas, eventos, redis } = montar();
    eventos.publicar.mockRejectedValueOnce(new Error('canal fechado'));
    await expect(alertas.registar(alerta())).rejects.toMatchObject({ estado: 503 });
    expect(redis.valores.size).toBe(0);
    await expect(alertas.registar(alerta())).resolves.toMatchObject({ estado: 'aceite' });
  });
});

// Decisão «Alertas ativos guardados no Redis» (SUG-06): guardar até ao fim, END apaga, GET /alerts/active lê
describe('alertas ativos', () => {
  const AGORA = Date.parse('2026-12-09T12:00:00.000Z');
  const CHAVE_PD = chaveAtivos('37.74,-25.67');

  function montarComRelogio(agora = AGORA) {
    const redis = redisFalso();
    const eventos = eventosFalsos();
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
    const relogio = vi.fn(() => agora);
    return {
      redis,
      log,
      relogio,
      alertas: criarServicoAlertas({ locais: LOCAIS, redis, eventos, logger: log, relogio }),
    };
  }

  it('START com fim: guarda no hash do local até à hora do fim', async () => {
    const { alertas, redis } = montarComRelogio();
    await alertas.registar(alerta({ fim: '2026-12-09T15:00:00.000Z' }));

    expect(redis.ttls.get(CHAVE_PD)).toBe(3 * 60 * 60);
    expect(await alertas.ativos(37.74, -25.67)).toEqual([
      {
        alertId: 'a1',
        fase: 'START',
        titulo: 'Chuva forte',
        descricao: 'Chuva forte prevista em Ponta Delgada.',
        inicio: '2026-12-09T10:00:00.000Z',
        fim: '2026-12-09T15:00:00.000Z',
      },
    ]);
  });

  it('sem fim: fica 24 horas', async () => {
    const { alertas, redis } = montarComRelogio();
    await alertas.registar(alerta());
    expect(redis.ttls.get(CHAVE_PD)).toBe(TTL_ATIVO_SEM_FIM_S);
  });

  it('as coordenadas arredondam a 2 casas, como o locationKey', async () => {
    const { alertas } = montarComRelogio();
    await alertas.registar(alerta());
    expect(await alertas.ativos(37.7412, -25.6716)).toHaveLength(1);
    expect(await alertas.ativos(38.72, -9.14)).toEqual([]);
  });

  it('uma fase nova substitui a anterior no mesmo alertId', async () => {
    const { alertas } = montarComRelogio();
    await alertas.registar(alerta({ tipo: 'PRIOR' }));
    await alertas.registar(alerta({ tipo: 'START' }));
    const ativos = await alertas.ativos(37.74, -25.67);
    expect(ativos.map((a) => a.fase)).toEqual(['START']);
  });

  it('END apaga o alerta ativo', async () => {
    const { alertas, redis } = montarComRelogio();
    await alertas.registar(alerta({ tipo: 'START' }));
    await alertas.registar(alerta({ tipo: 'END' }));
    expect(await alertas.ativos(37.74, -25.67)).toEqual([]);
    expect(redis.hashes.has(CHAVE_PD)).toBe(false);
  });

  it('com o fim já passado não guarda', async () => {
    const { alertas, redis } = montarComRelogio();
    await alertas.registar(alerta({ inicio: '2026-12-09T08:00:00.000Z', fim: '2026-12-09T11:00:00.000Z' }));
    expect(redis.hashes.has(CHAVE_PD)).toBe(false);
  });

  it('o prazo do hash só aumenta (NX e depois GT): um alerta curto não encurta um longo', async () => {
    const { alertas, redis } = montarComRelogio();
    await alertas.registar(alerta({ fim: '2026-12-09T18:00:00.000Z' }));
    const curto = {
      data: { ...alerta().data, alert: { id: 'a2', name: 'Vento' }, event: { endTime: '2026-12-09T13:00:00.000Z' } },
    };
    await alertas.registar(curto);
    expect(redis.ttls.get(CHAVE_PD)).toBe(6 * 60 * 60);
    expect(await alertas.ativos(37.74, -25.67)).toHaveLength(2);
  });

  it('os que já passaram do fim não saem na leitura, mesmo antes de o Redis os apagar', async () => {
    const { alertas, relogio } = montarComRelogio();
    await alertas.registar(alerta({ fim: '2026-12-09T13:00:00.000Z' }));
    relogio.mockReturnValue(Date.parse('2026-12-09T13:00:01.000Z'));
    expect(await alertas.ativos(37.74, -25.67)).toEqual([]);
  });

  it('ordena pelo início (sem início, no fim)', async () => {
    const { alertas } = montarComRelogio();
    const com = (id, inicio) => ({
      data: { ...alerta().data, alert: { id, name: id }, event: inicio ? { startTime: inicio } : {} },
    });
    await alertas.registar(com('sem-inicio', null));
    await alertas.registar(com('tarde', '2026-12-09T14:00:00.000Z'));
    await alertas.registar(com('cedo', '2026-12-09T09:00:00.000Z'));
    expect((await alertas.ativos(37.74, -25.67)).map((a) => a.alertId)).toEqual(['cedo', 'tarde', 'sem-inicio']);
  });

  it('Redis falha ao guardar: publica na mesma, não lança e avisa', async () => {
    const { alertas, redis, log } = montarComRelogio();
    redis.hSet.mockRejectedValueOnce(new Error('The client is closed'));
    await expect(alertas.registar(alerta())).resolves.toMatchObject({ estado: 'aceite' });
    expect(log.warn).toHaveBeenCalledWith(expect.objectContaining({ alertId: 'a1' }), expect.stringContaining('não guardado'));
  });

  it('Redis falha ao ler: 503 SERVICO_INDISPONIVEL', async () => {
    const { alertas, redis } = montarComRelogio();
    redis.falhar = true;
    await expect(alertas.ativos(37.74, -25.67)).rejects.toMatchObject({ estado: 503, codigo: 'SERVICO_INDISPONIVEL' });
  });

  it('um valor estragado no hash é ignorado', async () => {
    const { alertas, redis } = montarComRelogio();
    await alertas.registar(alerta());
    redis.hashes.get(CHAVE_PD).set('lixo', '{não é json');
    expect(await alertas.ativos(37.74, -25.67)).toHaveLength(1);
  });
});

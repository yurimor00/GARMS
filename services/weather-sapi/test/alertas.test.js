// SCRUM-103 (SUG-07): tradução do alerta do Tomorrow.io, repetidos no Redis e falhas (Redis, RabbitMQ).
import { describe, expect, it, vi } from 'vitest';
import { criarLogger } from '@garms/common';
import { TTL_REPETIDOS_S, criarServicoAlertas, lerAlertaTomorrow, lerLocaisTomorrow } from '../src/alertas.js';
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

// Lista de alertas da faixa (SUG-06, SCRUM-103): fases, empilhamento e o «×».
import { describe, expect, it } from 'vitest';
import { alertasVisiveis, alertaValido, descreverQuando, ESTADO_INICIAL, reduzirAlertas } from '../src/tempoReal/alertas.js';

const alerta = (fase, extra = {}) => ({
  alertId: 'chuva-1',
  fase,
  titulo: 'Chuva forte',
  descricao: 'Chuva forte prevista em Ponta Delgada.',
  inicio: '2026-12-09T10:00:00Z',
  fim: null,
  ...extra,
});

const receber = (estado, ...alertas) =>
  alertas.reduce((atual, a) => reduzirAlertas(atual, { tipo: 'recebido', alerta: a }), estado);

describe('alertaValido', () => {
  it('exige alertId e uma fase conhecida', () => {
    expect(alertaValido(alerta('START'))).toBe(true);
    expect(alertaValido(alerta('OUTRA'))).toBe(false);
    expect(alertaValido({ fase: 'START' })).toBe(false);
    expect(alertaValido(alerta('START', { alertId: '' }))).toBe(false);
    expect(alertaValido(null)).toBe(false);
  });
});

describe('reduzirAlertas', () => {
  it.each(['PRIOR', 'START', 'PUBLISH'])('%s mostra o alerta', (fase) => {
    const estado = receber(ESTADO_INICIAL, alerta(fase));
    expect(alertasVisiveis(estado)).toEqual([alerta(fase)]);
  });

  it('uma fase nova do mesmo alertId atualiza o alerta no mesmo lugar', () => {
    const outro = alerta('START', { alertId: 'vento-1', titulo: 'Vento forte' });
    const estado = receber(ESTADO_INICIAL, alerta('PRIOR'), outro, alerta('START', { titulo: 'Chuva muito forte' }));
    expect(alertasVisiveis(estado).map((a) => [a.alertId, a.fase, a.titulo])).toEqual([
      ['chuva-1', 'START', 'Chuva muito forte'],
      ['vento-1', 'START', 'Vento forte'],
    ]);
  });

  it('END tira só esse alerta', () => {
    const outro = alerta('START', { alertId: 'vento-1' });
    const estado = receber(ESTADO_INICIAL, alerta('START'), outro, alerta('END'));
    expect(alertasVisiveis(estado).map((a) => a.alertId)).toEqual(['vento-1']);
  });

  it('END de um alerta que não está na lista não muda nada de visível', () => {
    expect(alertasVisiveis(receber(ESTADO_INICIAL, alerta('END')))).toEqual([]);
  });

  it('ignora mensagens inválidas e ações desconhecidas', () => {
    expect(receber(ESTADO_INICIAL, { alertId: 'x' })).toBe(ESTADO_INICIAL);
    expect(reduzirAlertas(ESTADO_INICIAL, { tipo: 'outra' })).toBe(ESTADO_INICIAL);
  });

  it('sem descricao, inicio ou fim, ficam a null', () => {
    const [a] = alertasVisiveis(receber(ESTADO_INICIAL, { alertId: 'a', fase: 'START', titulo: 'T' }));
    expect(a).toEqual({ alertId: 'a', fase: 'START', titulo: 'T', descricao: null, inicio: null, fim: null });
  });
});

describe('«×» (esconder)', () => {
  const esconder = (estado, alertId = 'chuva-1') => reduzirAlertas(estado, { tipo: 'esconder', alertId });

  it('esconde o alerta enquanto a fase não muda', () => {
    let estado = esconder(receber(ESTADO_INICIAL, alerta('START')));
    expect(alertasVisiveis(estado)).toEqual([]);
    estado = receber(estado, alerta('START'));
    expect(alertasVisiveis(estado)).toEqual([]);
  });

  it('uma fase nova volta a mostrá-lo', () => {
    const estado = receber(esconder(receber(ESTADO_INICIAL, alerta('PRIOR'))), alerta('START'));
    expect(alertasVisiveis(estado).map((a) => a.fase)).toEqual(['START']);
  });

  it('END limpa o escondido: se o mesmo alerta voltar, aparece', () => {
    const estado = receber(esconder(receber(ESTADO_INICIAL, alerta('START'))), alerta('END'), alerta('START'));
    expect(alertasVisiveis(estado)).toHaveLength(1);
  });

  it('esconder um alertId que não está na lista não muda nada', () => {
    const estado = receber(ESTADO_INICIAL, alerta('START'));
    expect(esconder(estado, 'outro')).toBe(estado);
  });
});

describe('descreverQuando', () => {
  // 09/12/2026 às 14:00 nos Açores (UTC-1)
  const agora = new Date('2026-12-09T15:00:00Z');
  const quando = (fase, inicio, fim) => descreverQuando({ fase, inicio, fim }, agora, 'Atlantic/Azores');

  it('PRIOR: previsto a partir da hora de início (na hora local)', () => {
    expect(quando('PRIOR', '2026-12-09T16:00:00Z', null)).toBe('Previsto a partir das 15:00');
  });

  it('START: em curso até à hora do fim', () => {
    expect(quando('START', '2026-12-09T14:00:00Z', '2026-12-09T19:00:00Z')).toBe('Em curso até às 18:00');
  });

  it('noutro dia junta a data', () => {
    expect(quando('PRIOR', '2026-12-10T16:00:00Z', null)).toBe('Previsto a partir de 10/12 às 15:00');
    expect(quando('START', null, '2026-12-10T19:00:00Z')).toBe('Em curso até 10/12 às 18:00');
  });

  it('PUBLISH decide pelas horas: antes do início é previsto, depois é em curso', () => {
    expect(quando('PUBLISH', '2026-12-09T17:00:00Z', null)).toBe('Previsto a partir das 16:00');
    expect(quando('PUBLISH', '2026-12-09T14:00:00Z', '2026-12-09T20:00:00Z')).toBe('Em curso até às 19:00');
  });

  it('sem horas (ou inválidas) fica só a fase', () => {
    expect(quando('PRIOR', null, null)).toBe('Previsto');
    expect(quando('START', null, null)).toBe('Em curso');
    expect(quando('START', null, 'não é data')).toBe('Em curso');
    expect(quando('PUBLISH', null, null)).toBe('Em curso');
  });
});

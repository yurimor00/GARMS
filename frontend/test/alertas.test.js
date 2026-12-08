// Lista de alertas da faixa (SUG-06, SCRUM-103): fases, empilhamento e o «×».
import { describe, expect, it } from 'vitest';
import { alertasVisiveis, alertaValido, ESTADO_INICIAL, reduzirAlertas } from '../src/tempoReal/alertas.js';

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

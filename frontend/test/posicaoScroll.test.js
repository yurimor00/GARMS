import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHAVE, guardarPosicao, lerPosicao, reporQuandoCouber } from '../src/navegacao/posicaoScroll.js';

function armazenamentoFalso(inicial = {}) {
  const dados = { ...inicial };
  return {
    dados,
    getItem: (k) => (k in dados ? dados[k] : null),
    setItem: (k, v) => { dados[k] = String(v); },
    removeItem: (k) => { delete dados[k]; },
  };
}

describe('guardarPosicao e lerPosicao', () => {
  it('guarda o caminho e o scroll e lê uma só vez', () => {
    const s = armazenamentoFalso();
    guardarPosicao(s, '/wardrobe?categoria=2', 812.4);
    expect(lerPosicao(s)).toEqual({ caminho: '/wardrobe?categoria=2', y: 812 });
    expect(lerPosicao(s)).toBeNull();
  });

  it('ignora o que não é válido ou está no topo', () => {
    expect(lerPosicao(armazenamentoFalso({ [CHAVE]: 'não é json' }))).toBeNull();
    expect(lerPosicao(armazenamentoFalso({ [CHAVE]: '{"caminho":"/","y":0}' }))).toBeNull();
    expect(lerPosicao(armazenamentoFalso({ [CHAVE]: '{"y":300}' }))).toBeNull();
  });

  it('não lança se o sessionStorage estiver bloqueado', () => {
    const bloqueado = { getItem() { throw new Error('x'); }, setItem() { throw new Error('x'); }, removeItem() {} };
    expect(() => guardarPosicao(bloqueado, '/', 100)).not.toThrow();
    expect(lerPosicao(bloqueado)).toBeNull();
  });
});

describe('reporQuandoCouber', () => {
  let janela;
  let aoMudarTamanho;
  const ouvintes = {};

  beforeEach(() => {
    vi.useFakeTimers();
    aoMudarTamanho = null;
    for (const k of Object.keys(ouvintes)) delete ouvintes[k];
    janela = {
      innerHeight: 800,
      document: { documentElement: { scrollHeight: 800 }, body: {} },
      scrollTo: vi.fn(),
      setTimeout,
      clearTimeout,
      addEventListener: (e, f) => { ouvintes[e] = f; },
      removeEventListener: (e) => { delete ouvintes[e]; },
      ResizeObserver: class {
        constructor(f) { aoMudarTamanho = f; }
        observe() {}
        disconnect() { aoMudarTamanho = null; }
      },
    };
  });
  afterEach(() => vi.useRealTimers());

  const crescer = (altura) => {
    janela.document.documentElement.scrollHeight = altura;
    aoMudarTamanho?.();
  };

  it('espera que a página cresça e só então repõe', () => {
    const aoTerminar = vi.fn();
    reporQuandoCouber(1500, { janela, aoTerminar });
    expect(janela.scrollTo).not.toHaveBeenCalled();
    crescer(1800); // máximo 1000: ainda não chega
    expect(janela.scrollTo).not.toHaveBeenCalled();
    crescer(2600); // máximo 1800
    expect(janela.scrollTo).toHaveBeenCalledWith(0, 1500);
    expect(aoTerminar).toHaveBeenCalledOnce();
    expect(Object.keys(ouvintes)).toHaveLength(0);
  });

  it('repõe logo se a página já tiver altura', () => {
    janela.document.documentElement.scrollHeight = 3000;
    reporQuandoCouber(500, { janela });
    expect(janela.scrollTo).toHaveBeenCalledWith(0, 500);
  });

  it('desiste se a pessoa mexer, sem a puxar', () => {
    const aoTerminar = vi.fn();
    reporQuandoCouber(1500, { janela, aoTerminar });
    ouvintes.wheel();
    crescer(5000);
    expect(janela.scrollTo).not.toHaveBeenCalled();
    expect(aoTerminar).toHaveBeenCalledOnce();
  });

  it('no fim do prazo fica o mais perto possível', () => {
    reporQuandoCouber(1500, { janela, limiteMs: 1000 });
    crescer(1200); // máximo 400
    vi.advanceTimersByTime(1000);
    expect(janela.scrollTo).toHaveBeenCalledWith(0, 400);
  });

  it('cancelar não repõe nem chama aoTerminar', () => {
    const aoTerminar = vi.fn();
    const cancelar = reporQuandoCouber(1500, { janela, aoTerminar });
    cancelar();
    crescer(5000);
    vi.advanceTimersByTime(10_000);
    expect(janela.scrollTo).not.toHaveBeenCalled();
    expect(aoTerminar).not.toHaveBeenCalled();
  });
});

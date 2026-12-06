import { describe, expect, it } from 'vitest';
import { ESTADOS, estadoDoCodigo } from '../src/estados.js';

describe('estadoDoCodigo (decisão «Seis estados do tempo»)', () => {
  it.each([
    [0, 'limpo'],
    [1, 'limpo'],
    [2, 'nublado'],
    [3, 'nublado'],
    [45, 'nevoeiro'],
    [48, 'nevoeiro'],
    [51, 'chuva'],
    [57, 'chuva'],
    [61, 'chuva'],
    [67, 'chuva'],
    [80, 'chuva'],
    [82, 'chuva'],
    [71, 'neve'],
    [77, 'neve'],
    [85, 'neve'],
    [95, 'trovoada'],
    [99, 'trovoada'],
  ])('código WMO %i → %s', (codigo, estado) => {
    expect(estadoDoCodigo(codigo)).toEqual({ estado, conhecido: true });
  });

  it('um código fora da tabela conta como nublado e é marcado como desconhecido', () => {
    expect(estadoDoCodigo(42)).toEqual({ estado: 'nublado', conhecido: false });
  });

  it('só há seis estados', () => {
    expect(ESTADOS).toEqual(['limpo', 'nublado', 'nevoeiro', 'chuva', 'neve', 'trovoada']);
  });
});

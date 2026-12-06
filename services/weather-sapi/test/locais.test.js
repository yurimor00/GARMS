import { describe, expect, it } from 'vitest';
import { chaveLocal, coordenadasDaChave, coordenadasValidas } from '../src/locais.js';

describe('chave do local (lat/lon arredondadas a 2 casas)', () => {
  it('arredonda a 2 casas: pessoas na mesma zona partilham a chave', () => {
    expect(chaveLocal(37.7412, -25.6756)).toBe('37.74,-25.68');
    expect(chaveLocal(37.7449, -25.6751)).toBe('37.74,-25.68');
    expect(chaveLocal(37.7, 0)).toBe('37.70,0.00');
  });

  it('valores negativos muito perto de 0 não dão "-0.00"', () => {
    expect(chaveLocal(-0.001, -0.004)).toBe('0.00,0.00');
  });

  it('coordenadasDaChave desfaz a chave e recusa chaves inválidas', () => {
    expect(coordenadasDaChave('37.74,-25.68')).toEqual({ latitude: 37.74, longitude: -25.68 });
    expect(coordenadasDaChave('abc')).toBeNull();
    expect(coordenadasDaChave('91.00,0.00')).toBeNull();
    expect(coordenadasDaChave('1,2,3')).toBeNull();
  });

  it.each([
    [0, 0, true],
    [-90, -180, true],
    [90, 180, true],
    [90.01, 0, false],
    [0, -180.01, false],
    [Number.NaN, 0, false],
    ['37', 0, false],
  ])('coordenadasValidas(%s, %s) = %s', (lat, lon, esperado) => {
    expect(coordenadasValidas(lat, lon)).toBe(esperado);
  });
});

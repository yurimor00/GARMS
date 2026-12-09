// SCRUM-103 (decisão «Só cidades com alertas»): leitura do TOMORROW_LOCAIS, pesquisa e cidade mais próxima.
import { describe, expect, it } from 'vitest';
import { RAIO_KM, criarCobertura, distanciaKm, lerEntradasTomorrow } from '../src/cobertura.js';

const PONTA_DELGADA = { cidade: 'Ponta Delgada', pais: 'Portugal', latitude: 37.74, longitude: -25.67 };

describe('lerEntradasTomorrow (TOMORROW_LOCAIS)', () => {
  it('lê o id, as coordenadas arredondadas, a cidade e o país', () => {
    expect(lerEntradasTomorrow('garms-ponta-delgada=37.7412,-25.6687|Ponta Delgada|Portugal')).toEqual([
      { id: 'garms-ponta-delgada', locationKey: '37.74,-25.67', ...PONTA_DELGADA },
    ]);
  });

  it('formato antigo (só coordenadas): continua válido, sem cidade', () => {
    expect(lerEntradasTomorrow('a=38.72,-9.14')).toEqual([
      { id: 'a', locationKey: '38.72,-9.14', latitude: 38.72, longitude: -9.14, cidade: null, pais: null },
    ]);
  });

  it('vazio ou em falta: nenhuma entrada', () => {
    expect(lerEntradasTomorrow(undefined)).toEqual([]);
    expect(lerEntradasTomorrow('')).toEqual([]);
  });

  it.each([
    'a=37.74,-25.67|Ponta Delgada', // falta o país
    'a=37.74,-25.67||Portugal', // falta a cidade
    'a=37.74,-25.67|Ponta Delgada|Portugal|extra',
    'a=37.74|Ponta Delgada|Portugal',
    '=37.74,-25.67|Ponta Delgada|Portugal',
  ])('"%s" → erro no arranque', (texto) => {
    expect(() => lerEntradasTomorrow(texto)).toThrow(/TOMORROW_LOCAIS inválido/);
  });
});

describe('distanciaKm', () => {
  it('Ponta Delgada → Ribeira Grande ≈ 16 km; mesmo ponto = 0', () => {
    expect(distanciaKm(37.74, -25.67, 37.82, -25.52)).toBeCloseTo(15.6, 0);
    expect(distanciaKm(37.74, -25.67, 37.74, -25.67)).toBe(0);
  });
});

describe('criarCobertura', () => {
  const cobertura = criarCobertura(
    lerEntradasTomorrow(
      'pdl=37.74,-25.67|Ponta Delgada|Portugal; pdl2=37.741,-25.668|Ponta Delgada|Portugal; ' +
        'lis=38.72,-9.14|Lisboa|Portugal; sem-nome=32.65,-16.91',
    ),
  );

  it('só as entradas com nome e sem repetir o mesmo local', () => {
    expect(cobertura.cidades).toEqual([PONTA_DELGADA, { cidade: 'Lisboa', pais: 'Portugal', latitude: 38.72, longitude: -9.14 }]);
  });

  it.each(['Ponta', 'ponta delgáda', 'DELG'])('procurar("%s") encontra Ponta Delgada sem acentos nem maiúsculas', (q) => {
    expect(cobertura.procurar(q)).toEqual([PONTA_DELGADA]);
  });

  it('procurar uma cidade sem alertas: lista vazia', () => {
    expect(cobertura.procurar('Porto')).toEqual([]);
  });

  it('maisProxima: dentro do raio dá a cidade coberta (GPS na Universidade, em Ponta Delgada)', () => {
    expect(cobertura.maisProxima(37.75, -25.66)).toEqual(PONTA_DELGADA);
  });

  it('maisProxima: escolhe a mais perto', () => {
    expect(cobertura.maisProxima(38.7, -9.2).cidade).toBe('Lisboa');
  });

  it(`maisProxima: mais longe do que ${RAIO_KM} km dá null (Nordeste, Porto)`, () => {
    expect(cobertura.maisProxima(37.83, -25.15)).toBeNull();
    expect(cobertura.maisProxima(41.15, -8.61)).toBeNull();
  });

  it('sem cidades: nada para procurar nem para encaixar', () => {
    const vazia = criarCobertura([]);
    expect(vazia.procurar('Ponta')).toEqual([]);
    expect(vazia.maisProxima(37.74, -25.67)).toBeNull();
  });
});

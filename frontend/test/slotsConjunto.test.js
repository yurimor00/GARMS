import { describe, expect, it } from 'vitest';
import {
  SLOTS_INICIAIS,
  alternarPecaNosSlots,
  mapearSlotsIniciais,
  slotsCompativeis,
} from '../src/paginas/Conjuntos/slotsConjunto.js';

const peca = (idPeca, categoria) => ({ idPeca, nome: `Peça ${idPeca}`, categoria: { nome: categoria } });

const camisola = peca(1, 'Partes de cima');
const tshirt = peca(2, 'Partes de cima');
const calcas = peca(3, 'Partes de baixo');
const botas = peca(4, 'Calçado');
const casaco = peca(5, 'Casacos');

describe('espaços do conjunto (SCRUM-74)', () => {
  it('o calçado só vai para o espaço Calçado (não para Parte de baixo)', () => {
    expect(slotsCompativeis(botas)).toEqual(['shoes']);
    const { slots } = alternarPecaNosSlots({ ...SLOTS_INICIAIS }, botas, null);
    expect(slots.shoes).toBe(4);
    expect(slots.bottom).toBeNull();
  });

  it('uma parte de cima pode ir para Parte de cima ou Casaco', () => {
    expect(slotsCompativeis(camisola)).toEqual(['top', 'outer']);
    let { slots } = alternarPecaNosSlots({ ...SLOTS_INICIAIS }, camisola, null);
    ({ slots } = alternarPecaNosSlots(slots, tshirt, null));
    expect(slots).toMatchObject({ top: 1, outer: 2 });
  });

  it('com um espaço ativo, coloca a peça nesse espaço pela ordem escolhida', () => {
    const { slots } = alternarPecaNosSlots({ ...SLOTS_INICIAIS }, camisola, 'outer');
    expect(slots).toMatchObject({ top: null, outer: 1 });
  });

  it('recusa uma peça num espaço incompatível', () => {
    const inicial = { ...SLOTS_INICIAIS };
    const { slots, erro } = alternarPecaNosSlots(inicial, calcas, 'shoes');
    expect(erro).toMatch(/Calçado/);
    expect(slots).toBe(inicial);
  });

  it('clicar de novo numa peça escolhida retira-a', () => {
    const { slots } = alternarPecaNosSlots({ ...SLOTS_INICIAIS, outer: 5 }, casaco, null);
    expect(slots.outer).toBeNull();
  });

  it('na edição, distribui as peças guardadas pelos espaços compatíveis', () => {
    const mapa = new Map([camisola, tshirt, calcas, botas].map((p) => [p.idPeca, p]));
    expect(mapearSlotsIniciais([4, 3, 1, 2], mapa)).toEqual({ top: 1, bottom: 3, outer: 2, shoes: 4 });
  });
});

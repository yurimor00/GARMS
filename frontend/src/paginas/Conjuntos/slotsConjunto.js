// Espaços do criador e do editor de conjuntos (SCRUM-74, SCRUM-76): cada espaço só aceita
// peças de certas categorias do catálogo. Uma parte de cima pode ir para o espaço da parte de cima
// ou para o do casaco (por cima de outra);
// o utilizador preenche os espaços pela ordem que quiser.

export const SLOTS_CONJUNTO = [
  { chave: 'top', rotulo: 'Parte de cima', categorias: ['partes de cima', 'vestidos'] },
  { chave: 'bottom', rotulo: 'Parte de baixo', categorias: ['partes de baixo'] },
  { chave: 'outer', rotulo: 'Casaco', categorias: ['partes de cima', 'casacos'] },
  { chave: 'shoes', rotulo: 'Calçado', categorias: ['calcado'] },
];

export const SLOTS_INICIAIS = Object.freeze(
  Object.fromEntries(SLOTS_CONJUNTO.map((slot) => [slot.chave, null])),
);

// Compara nomes de categoria sem maiúsculas nem acentos ("Calçado" → "calcado").
function normalizar(texto) {
  return (texto ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim()
    .toLowerCase();
}

export function slotAceitaPeca(chaveSlot, peca) {
  const slot = SLOTS_CONJUNTO.find((s) => s.chave === chaveSlot);
  return Boolean(slot?.categorias.includes(normalizar(peca?.categoria?.nome)));
}

export function slotsCompativeis(peca) {
  return SLOTS_CONJUNTO.filter((slot) => slotAceitaPeca(slot.chave, peca)).map((s) => s.chave);
}

export function rotuloSlot(chaveSlot) {
  return SLOTS_CONJUNTO.find((s) => s.chave === chaveSlot)?.rotulo ?? chaveSlot;
}

// Primeiro espaço compatível que esteja livre; se estiverem todos ocupados, o primeiro compatível.
// Devolve null se a peça não encaixar em nenhum espaço.
export function escolherSlot(slots, peca) {
  const compativeis = slotsCompativeis(peca);
  if (compativeis.length === 0) return null;
  return compativeis.find((chave) => slots[chave] === null) ?? compativeis[0];
}

export function slotOndeEsta(slots, idPeca) {
  return SLOTS_CONJUNTO.find((s) => slots[s.chave] === idPeca)?.chave ?? null;
}

// Coloca (ou retira) uma peça. Com um espaço ativo, só esse espaço é usado; sem ele,
// a peça vai para o primeiro espaço compatível livre. Devolve { slots, erro }.
export function alternarPecaNosSlots(slots, peca, slotAtivo) {
  const atual = slotOndeEsta(slots, peca.idPeca);

  // Clicar numa peça já escolhida retira-a (exceto se o utilizador a quer mudar de espaço).
  if (atual && (!slotAtivo || slotAtivo === atual)) {
    return { slots: { ...slots, [atual]: null }, erro: null };
  }

  const destino = slotAtivo ?? escolherSlot(slots, peca);
  if (!destino) {
    return { slots, erro: 'Esta peça não tem uma categoria que encaixe num espaço do conjunto.' };
  }
  if (!slotAceitaPeca(destino, peca)) {
    return { slots, erro: `Esta peça não pode ir para ${rotuloSlot(destino)}.` };
  }

  const proximo = { ...slots };
  if (atual) proximo[atual] = null;
  proximo[destino] = peca.idPeca;
  return { slots: proximo, erro: null };
}

// Edição: distribui as peças de um conjunto já guardado pelos espaços compatíveis.
// Peças sem categoria conhecida (ex.: eliminadas) ficam no primeiro espaço livre.
export function mapearSlotsIniciais(idsPecas, mapaPecasPorId) {
  const slots = { ...SLOTS_INICIAIS };
  const semEspaco = [];

  for (const idPeca of idsPecas) {
    if (slotOndeEsta(slots, idPeca)) continue;
    const peca = mapaPecasPorId.get(idPeca);
    const livre = slotsCompativeis(peca).find((chave) => slots[chave] === null);
    if (livre) slots[livre] = idPeca;
    else semEspaco.push(idPeca);
  }

  for (const idPeca of semEspaco) {
    const livre = SLOTS_CONJUNTO.find((s) => slots[s.chave] === null);
    if (livre) slots[livre.chave] = idPeca;
  }

  return slots;
}

export function idsDosSlots(slots) {
  return SLOTS_CONJUNTO.map((s) => slots[s.chave]).filter((id) => id !== null && id !== undefined);
}

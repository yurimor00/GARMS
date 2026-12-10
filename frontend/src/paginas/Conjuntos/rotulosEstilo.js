// Nomes dos estilos (ENUM da BD) como aparecem na interface, em português de Portugal.
const ROTULOS_ESTILO = {
  casual: 'Casual',
  minimalista: 'Minimalista',
  classico: 'Clássico',
  elegante: 'Elegante',
  desportivo: 'Desportivo',
  streetwear: 'Streetwear',
  boho: 'Boho',
};

export function rotuloEstilo(codigo) {
  return ROTULOS_ESTILO[codigo] ?? codigo;
}

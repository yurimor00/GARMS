// Chave de um local: latitude e longitude arredondadas a 2 casas (≈ 1 km), ex.: "37.74,-25.67".
// É a chave da cache no Redis (pessoas na mesma zona partilham a previsão) e o locationKey dos eventos.

const arredondar = (valor) => (Math.round(valor * 100) / 100).toFixed(2);

/** @param {number} latitude @param {number} longitude */
export function chaveLocal(latitude, longitude) {
  // toFixed nunca escreve "-0.00", por isso o mesmo sítio dá sempre a mesma chave
  return `${arredondar(latitude)},${arredondar(longitude)}`;
}

/** "37.74,-25.67" → { latitude: 37.74, longitude: -25.67 } (null se a chave não for válida) */
export function coordenadasDaChave(chave) {
  const partes = String(chave).split(',').map(Number);
  if (partes.length !== 2 || !coordenadasValidas(partes[0], partes[1])) return null;
  return { latitude: partes[0], longitude: partes[1] };
}

export function coordenadasValidas(latitude, longitude) {
  return (
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    longitude >= -180 &&
    longitude <= 180
  );
}

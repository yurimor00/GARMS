// Cidades com alertas (SCRUM-103, decisão «Só cidades com alertas»). Só há alertas para os locais registados no
// Tomorrow.io (TOMORROW_LOCAIS), por isso só esses podem ser escolhidos como localização:
//   - GET /geocoding (SUG-04) procura só nestas cidades;
//   - GET /locations/nearest dá à Account PAPI a cidade coberta mais próxima (até RAIO_KM), para gravar a
//     localização com as coordenadas exatas do local do alerta (o locationKey bate sempre certo).
//
// TOMORROW_LOCAIS: entradas separadas por ";", cada uma "id=latitude,longitude|Cidade|País":
//   "garms-ponta-delgada=37.74,-25.67|Ponta Delgada|Portugal"
// O "|Cidade|País" é opcional (formato antigo): o local continua a receber alertas, mas não aparece para escolher.
import { chaveLocal, coordenadasValidas } from './locais.js';

/** Distância máxima entre a posição da pessoa e a cidade coberta (aprovado a 09/12: maior parte de São Miguel). */
export const RAIO_KM = 30;

const RAIO_TERRA_KM = 6371;
const arredondar = (valor) => Math.round(valor * 100) / 100;

/**
 * @param {string | undefined} texto TOMORROW_LOCAIS
 * @returns {{ id: string, locationKey: string, latitude: number, longitude: number, cidade: string | null,
 *   pais: string | null }[]} lança se uma entrada estiver mal escrita (falha no arranque)
 */
export function lerEntradasTomorrow(texto) {
  const entradas = [];
  for (const entrada of (texto ?? '').split(';').map((e) => e.trim()).filter(Boolean)) {
    const invalida = () =>
      new Error(`TOMORROW_LOCAIS inválido: "${entrada}" (ex.: garms-ponta-delgada=37.74,-25.67|Ponta Delgada|Portugal)`);
    const i = entrada.indexOf('=');
    const id = i < 0 ? '' : entrada.slice(0, i).trim();
    const [coordenadas, cidade, pais, ...resto] = (i < 0 ? '' : entrada.slice(i + 1)).split('|').map((p) => p.trim());
    const [latitude, longitude] = (coordenadas ?? '').split(',').map(Number);
    if (!id || !coordenadasValidas(latitude, longitude) || resto.length) throw invalida();
    // Com nome, o país também é obrigatório (o esquema Cidade exige os dois)
    if (cidade !== undefined && (!cidade || !pais)) throw invalida();
    entradas.push({
      id,
      locationKey: chaveLocal(latitude, longitude),
      latitude: arredondar(latitude),
      longitude: arredondar(longitude),
      cidade: cidade ?? null,
      pais: pais ?? null,
    });
  }
  return entradas;
}

/** Distância em km entre dois pontos (fórmula de Haversine). */
export function distanciaKm(latitude1, longitude1, latitude2, longitude2) {
  const rad = (graus) => (graus * Math.PI) / 180;
  const a =
    Math.sin(rad(latitude2 - latitude1) / 2) ** 2 +
    Math.cos(rad(latitude1)) * Math.cos(rad(latitude2)) * Math.sin(rad(longitude2 - longitude1) / 2) ** 2;
  return 2 * RAIO_TERRA_KM * Math.asin(Math.sqrt(a));
}

/** "Ponta Delgada" e "ponta delgáda" comparam igual: sem maiúsculas nem acentos. */
const normalizar = (texto) =>
  texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();

/**
 * @param {ReturnType<typeof lerEntradasTomorrow>} entradas
 */
export function criarCobertura(entradas) {
  // Só as que têm nome; o mesmo sítio registado duas vezes no Tomorrow.io aparece uma vez
  const porChave = new Map();
  for (const { locationKey, cidade, pais, latitude, longitude } of entradas) {
    if (cidade && !porChave.has(locationKey)) porChave.set(locationKey, { cidade, pais, latitude, longitude });
  }
  const cidades = [...porChave.values()];

  return {
    cidades,

    /** GET /geocoding: cidades cobertas cujo nome contém o texto. */
    procurar(texto) {
      const procurado = normalizar(texto);
      return cidades.filter((c) => normalizar(c.cidade).includes(procurado));
    },

    /** GET /locations/nearest: a cidade coberta mais próxima até RAIO_KM, ou null. */
    maisProxima(latitude, longitude) {
      let melhor = null;
      let menor = Infinity;
      for (const c of cidades) {
        const distancia = distanciaKm(latitude, longitude, c.latitude, c.longitude);
        if (distancia < menor) {
          melhor = c;
          menor = distancia;
        }
      }
      return menor <= RAIO_KM ? melhor : null;
    },
  };
}

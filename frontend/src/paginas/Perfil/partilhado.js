// Funções e listas do Perfil que outros ecrãs também usam (ex.: o ecrã Hoje, SCRUM-115). Ficam fora dos
// ficheiros dos componentes para o Fast Refresh do Vite continuar a funcionar (react-refresh/only-export-components).

/** Estilos do contrato (Estilo) e como aparecem na interface. */
export const ESTILOS = [
  { valor: 'casual', nome: 'Casual' },
  { valor: 'minimalista', nome: 'Minimalista' },
  { valor: 'classico', nome: 'Clássico' },
  { valor: 'elegante', nome: 'Elegante' },
  { valor: 'desportivo', nome: 'Desportivo' },
  { valor: 'streetwear', nome: 'Streetwear' },
  { valor: 'boho', nome: 'Boho' },
];

/** Arredonda a 2 casas decimais (cerca de 1 km): o contrato e o NFR-05 não guardam mais do que isso. */
const arredondar = (valor) => Math.round(valor * 100) / 100;

/**
 * Pede a posição ao browser; rejeita se não houver GPS ou se a pessoa recusar.
 */
export function obterPosicao() {
  return new Promise((resolve, reject) => {
    if (!globalThis.navigator?.geolocation) {
      reject(new Error('sem GPS'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve({ latitude: arredondar(coords.latitude), longitude: arredondar(coords.longitude) }),
      reject,
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 600000 },
    );
  });
}

// Funções e listas do Perfil que outros ecrãs também usam (ex.: o ecrã Hoje, SCRUM-115). Ficam fora dos
// ficheiros dos componentes para o Fast Refresh do Vite continuar a funcionar (react-refresh/only-export-components).
import { ErroApi } from '../../api/cliente.js';

// Decisão «Só cidades com alertas» (SCRUM-103): só se pode escolher uma cidade com alertas meteorológicos.
export const MENSAGEM_SEM_ALERTAS = 'Ainda não há alertas meteorológicos na tua zona. Escolhe uma das cidades disponíveis.';
export const MENSAGEM_CIDADE_SEM_ALERTAS = 'Ainda não há alertas meteorológicos para essa cidade.';
export const AJUDA_CIDADES = 'Só aparecem as cidades com alertas meteorológicos (por agora, Ponta Delgada).';

/** 422 do PUT /me/location quando a posição fica a mais de 30 km de uma cidade com alertas. */
export function foraDasZonasComAlertas(erro) {
  return erro instanceof ErroApi && erro.erroDoCampo('latitude') === 'fora das zonas com alertas';
}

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

// Tradução do código de tempo WMO do Open-Meteo (weather_code) para os seis estados do GARMS.
// Decisão «Seis estados do tempo» (SCRUM-125): uma lista pequena e fechada, fácil de usar nas regras das
// sugestões (ex.: chuva → peça impermeável) e no ícone do ecrã Hoje.
// Tabela WMO: https://open-meteo.com/en/docs (secção «WMO Weather interpretation codes»).

export const ESTADOS = ['limpo', 'nublado', 'nevoeiro', 'chuva', 'neve', 'trovoada'];

const POR_CODIGO = new Map([
  [0, 'limpo'], // céu limpo
  [1, 'limpo'], // quase limpo
  [2, 'nublado'], // parcialmente nublado
  [3, 'nublado'], // encoberto
  [45, 'nevoeiro'],
  [48, 'nevoeiro'], // nevoeiro com geada
  ...[51, 53, 55, 56, 57].map((c) => [c, 'chuva']), // chuvisco (e chuvisco gelado)
  ...[61, 63, 65, 66, 67].map((c) => [c, 'chuva']), // chuva (e chuva gelada)
  ...[80, 81, 82].map((c) => [c, 'chuva']), // aguaceiros
  ...[71, 73, 75, 77].map((c) => [c, 'neve']), // neve e grãos de neve
  ...[85, 86].map((c) => [c, 'neve']), // aguaceiros de neve
  ...[95, 96, 99].map((c) => [c, 'trovoada']), // trovoada (com ou sem granizo)
]);

/**
 * @param {number} codigo weather_code do Open-Meteo
 * @returns {{ estado: string, conhecido: boolean }} um código fora da tabela conta como «nublado»
 */
export function estadoDoCodigo(codigo) {
  const estado = POR_CODIGO.get(codigo);
  return estado ? { estado, conhecido: true } : { estado: 'nublado', conhecido: false };
}

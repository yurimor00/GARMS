// Datas no formato do campo de data do browser ("AAAA-MM-DD"), usadas no «Registar uso» (HIS-01) e no
// histórico (HIS-02). As contas são feitas em UTC sobre a data já escrita, para não dependerem do fuso.

const DIA_MS = 24 * 60 * 60 * 1000;
const DIAS_DA_SEMANA = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];

/** Data de hoje no fuso do dispositivo ("AAAA-MM-DD"). Recebe o instante para os testes. */
export function dataDeHoje(agora = new Date()) {
  const local = new Date(agora.getTime() - agora.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
}

/** "2026-12-09" → "09/12/2026". */
export const dataLegivel = (data) => data.split('-').reverse().join('/');

/** "AAAA-MM-DD" + n dias (n pode ser negativo). */
export function somarDias(data, n) {
  return new Date(Date.parse(`${data}T00:00:00Z`) + n * DIA_MS).toISOString().slice(0, 10);
}

/** "2026-12-09" → "quarta-feira". */
export const diaDaSemana = (data) => DIAS_DA_SEMANA[new Date(`${data}T00:00:00Z`).getUTCDay()];

/** Semana (segunda a domingo) que contém a data: { desde, ate }. */
export function semanaDe(data) {
  const posicao = (new Date(`${data}T00:00:00Z`).getUTCDay() + 6) % 7; // 0 = segunda
  const desde = somarDias(data, -posicao);
  return { desde, ate: somarDias(desde, 6) };
}

// Datas no formato do campo de data do browser ("AAAA-MM-DD"), usadas no «Registar uso» (HIS-01).

/** Data de hoje no fuso do dispositivo ("AAAA-MM-DD"). Recebe o instante para os testes. */
export function dataDeHoje(agora = new Date()) {
  const local = new Date(agora.getTime() - agora.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
}

/** "2026-12-09" → "09/12/2026". */
export const dataLegivel = (data) => data.split('-').reverse().join('/');
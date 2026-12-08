// Regras das preferências (SCRUM-124). Como em src/contas.js, não sabe nada de HTTP: recebe o cliente
// da User SAPI (funções que devolvem dados ou null) e lança 404 quando a conta já não existe (por
// exemplo, apagada enquanto a EAPI ainda tinha o sub → idUtilizador no Redis).
import { naoEncontrado } from '@garms/common';

/**
 * @param {ReturnType<typeof import('./userSapi.js').criarClienteUserSapi>} userSapi
 */
export function criarServicoPreferencias(userSapi) {
  const ouNaoEncontrado = (valor) => {
    if (!valor) throw naoEncontrado();
    return valor;
  };

  return {
    /** PER-04, SUG-01 (GET /me/preferences). */
    async obter(idUtilizador) {
      return ouNaoEncontrado(await userSapi.obterPreferencias(idUtilizador));
    },

    /** PER-05 (PUT /me/preferences): os dados já vêm validados (máx. 3 estilos, sem repetidos). */
    async guardarEstilos(idUtilizador, dados) {
      return ouNaoEncontrado(await userSapi.substituirEstilos(idUtilizador, dados));
    },
  };
}

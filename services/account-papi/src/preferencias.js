// Regras das preferências (SCRUM-124). Como em src/contas.js, não sabe nada de HTTP: recebe o cliente
// da User SAPI (funções que devolvem dados ou null) e lança 404 quando a conta já não existe (por
// exemplo, apagada enquanto a EAPI ainda tinha o sub → idUtilizador no Redis).
import { naoEncontrado } from '@garms/common';

const EVENTO_PREFERENCIAS = 'user.preferences.updated';
const EVENTO_LOCALIZACAO = 'user.location.updated';

/**
 * @param {{
 *   userSapi: ReturnType<typeof import('./userSapi.js').criarClienteUserSapi>,
 *   eventos: { publicarSemFalhar: (tipo: string, evento: object) => Promise<object | null> },
 * }} dependencias
 */
export function criarServicoPreferencias({ userSapi, eventos }) {
  const ouNaoEncontrado = (valor) => {
    if (!valor) throw naoEncontrado();
    return valor;
  };

  return {
    /** PER-04, SUG-01 (GET /me/preferences). */
    async obter(idUtilizador) {
      return ouNaoEncontrado(await userSapi.obterPreferencias(idUtilizador));
    },

    /**
     * PER-05 (PUT /me/preferences): os dados já vêm validados (máx. 3 estilos, sem repetidos).
     * Depois de gravar, publica user.preferences.updated para o Recommendation Service manter a sua
     * cópia (PreferenciaCopia) sem ler dw_principal (regra 5). Se o RabbitMQ falhar, as preferências
     * ficam gravadas na mesma: publicarSemFalhar só regista o erro no log.
     */
    async guardarEstilos(idUtilizador, dados) {
      const guardadas = ouNaoEncontrado(await userSapi.substituirEstilos(idUtilizador, dados));
      await eventos.publicarSemFalhar(EVENTO_PREFERENCIAS, { idUtilizador, data: guardadas });
      return guardadas;
    },

    /**
     * PER-06 (PUT /me/notifications): liga ou desliga os avisos meteorológicos. Sem evento: quem usa
     * este valor é a EAPI, que o lê do GET /me/preferences quando chega um alerta.
     */
    async alterarNotificacoes(idUtilizador, notificacoesAtivas) {
      const prefs = ouNaoEncontrado(await userSapi.alterarPreferencias(idUtilizador, { notificacoesAtivas }));
      return { notificacoesAtivas: prefs.notificacoesAtivas };
    },

    /**
     * SUG-05 (PUT /me/location): a localização já vem validada e arredondada (validarLocalizacao).
     * Substitui os quatro campos na User SAPI e publica user.location.updated: a Weather SAPI passa a
     * seguir o local (se houver coordenadas). Se o RabbitMQ falhar, a localização fica gravada na mesma.
     */
    async guardarLocalizacao(idUtilizador, localizacao) {
      const prefs = ouNaoEncontrado(await userSapi.alterarPreferencias(idUtilizador, localizacao));
      const guardada = {
        localizacaoAtiva: prefs.localizacaoAtiva,
        cidade: prefs.cidade,
        latitude: prefs.latitude,
        longitude: prefs.longitude,
      };
      await eventos.publicarSemFalhar(EVENTO_LOCALIZACAO, { idUtilizador, data: guardada });
      return guardada;
    },
  };
}

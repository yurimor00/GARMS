// Regras das preferências (SCRUM-124). Como em src/contas.js, não sabe nada de HTTP: recebe o cliente
// da User SAPI (funções que devolvem dados ou null) e lança 404 quando a conta já não existe (por
// exemplo, apagada enquanto a EAPI ainda tinha o sub → idUtilizador no Redis).
import { naoEncontrado, servicoIndisponivel, validacao } from '@garms/common';

const EVENTO_PREFERENCIAS = 'user.preferences.updated';
const EVENTO_LOCALIZACAO = 'user.location.updated';

/**
 * @param {{
 *   userSapi: ReturnType<typeof import('./userSapi.js').criarClienteUserSapi>,
 *   weatherSapi?: ReturnType<typeof import('./weatherSapi.js').criarClienteWeatherSapi> | null,
 *   eventos: { publicarSemFalhar: (tipo: string, evento: object) => Promise<object | null> },
 * }} dependencias
 *   weatherSapi: só para a localização (SUG-05). Sem ela (WEATHER_SAPI_URL), o PUT /me/location responde 503.
 */
export function criarServicoPreferencias({ userSapi, weatherSapi = null, eventos }) {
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
     * PER-06 / SCRUM-97: guarda uma ou ambas as preferências separadamente.
     * notificacoesAtivas continua a filtrar weather:alert na EAPI; os lembretes de eventos
     * serão consumidos pelo serviço de eventos quando estiver implementado.
     */
    async alterarNotificacoes(idUtilizador, alteracoes) {
      const prefs = ouNaoEncontrado(await userSapi.alterarPreferencias(idUtilizador, alteracoes));
      return Object.fromEntries(Object.keys(alteracoes).map((campo) => [campo, prefs[campo]]));
    },

    /**
     * SUG-05 (PUT /me/location): a localização já vem validada e arredondada (validarLocalizacao).
     * Decisão «Só cidades com alertas» (SCRUM-103): só se grava uma cidade com alertas. A Weather SAPI dá a
     * mais próxima (até 30 km) e grava-se essa, com o nome e as coordenadas do local do alerta, para o aviso
     * bater sempre certo; mais longe, 422. Com GPS, localizacaoAtiva continua true.
     * Substitui os quatro campos na User SAPI e publica user.location.updated: a Weather SAPI passa a
     * seguir o local. Se o RabbitMQ falhar, a localização fica gravada na mesma.
     */
    async guardarLocalizacao(idUtilizador, { localizacaoAtiva, latitude, longitude }) {
      if (!weatherSapi) throw servicoIndisponivel();
      const coberta = await weatherSapi.cidadeMaisProxima(latitude, longitude);
      if (!coberta) throw validacao([{ campo: 'latitude', erro: 'fora das zonas com alertas' }]);

      const localizacao = {
        localizacaoAtiva,
        cidade: coberta.cidade,
        latitude: coberta.latitude,
        longitude: coberta.longitude,
      };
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

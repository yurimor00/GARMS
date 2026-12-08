// Cliente da User SAPI (contracts/user-sapi.yaml 2.0.1). É o único ficheiro da Account PAPI que conhece
// os caminhos e os estados HTTP da User SAPI: as regras (src/contas.js) só veem funções que devolvem
// um utilizador ou null.
//
// Estados previstos pelo contrato → resultado; qualquer outro (401 chave errada, 422, 5xx, resposta sem
// idUtilizador) → 503 SERVICO_INDISPONIVEL, com o detalhe no log. Um 422 da User SAPI quer dizer um bug
// nosso (a Account PAPI já validou os dados), não um erro de quem usa a app.
import { criarClienteInterno, respostaInesperada } from '@garms/common';

const SERVICO = 'user-sapi';

/** UtilizadorRegisto com o mínimo que a Account PAPI usa; protege contra respostas estranhas. */
function utilizadorValido(corpo) {
  return Number.isInteger(corpo?.idUtilizador) && corpo.idUtilizador >= 1 && typeof corpo.authSub === 'string';
}

/**
 * @param {{ url: string, chaveInterna: string, timeoutMs?: number, fetch?: typeof fetch }} opcoes
 */
export function criarClienteUserSapi({ url, chaveInterna, timeoutMs, fetch }) {
  const cliente = criarClienteInterno({ servico: SERVICO, url, chaveInterna, timeoutMs, fetch });

  /** 200 com um UtilizadorRegisto → utilizador; 404 → null; resto → 503. */
  function utilizadorOuNull(operacao, resposta) {
    if (resposta.estado === 200 && utilizadorValido(resposta.corpo)) return resposta.corpo;
    if (resposta.estado === 404) return null;
    throw respostaInesperada(SERVICO, operacao, resposta);
  }

  return {
    /** ACC-01: GET /users?authSub= → UtilizadorRegisto ou null (ainda não há conta). */
    async procurarPorAuthSub(authSub) {
      const resposta = await cliente.pedido('GET', '/users', { consulta: { authSub } });
      return utilizadorOuNull('GET /users', resposta);
    },

    /**
     * ACC-01: POST /users → UtilizadorRegisto criado (201), ou null se a User SAPI responder 409
     * (o authSub ou o email já existem; quem distingue os dois casos é src/contas.js).
     */
    async criar({ authSub, nome, email }) {
      const resposta = await cliente.pedido('POST', '/users', { corpo: { authSub, nome, email } });
      if (resposta.estado === 201 && utilizadorValido(resposta.corpo)) return resposta.corpo;
      if (resposta.estado === 409) return null;
      throw respostaInesperada(SERVICO, 'POST /users', resposta);
    },

    /** ACC-04, PER-07: GET /users/{idUtilizador} → UtilizadorRegisto ou null. */
    async obterPorId(idUtilizador) {
      const resposta = await cliente.pedido('GET', `/users/${encodeURIComponent(idUtilizador)}`);
      return utilizadorOuNull('GET /users/{idUtilizador}', resposta);
    },

    /** PER-04, PER-07: GET /users/{idUtilizador}/preferences → PreferenciasUtilizador ou null. */
    async obterPreferencias(idUtilizador) {
      const operacao = 'GET /users/{idUtilizador}/preferences';
      const resposta = await cliente.pedido('GET', `/users/${encodeURIComponent(idUtilizador)}/preferences`);
      if (resposta.estado === 200 && preferenciasValidas(resposta.corpo)) return resposta.corpo;
      if (resposta.estado === 404) return null;
      throw respostaInesperada(SERVICO, operacao, resposta);
    },
  };
}

/** PreferenciasUtilizador com o mínimo que a Account PAPI usa; protege contra respostas estranhas. */
function preferenciasValidas(corpo) {
  return (
    Array.isArray(corpo?.estilos) &&
    ['priorizarFavorito', 'evitarRepeticao', 'aprenderComUso', 'localizacaoAtiva', 'notificacoesAtivas'].every(
      (campo) => typeof corpo[campo] === 'boolean',
    )
  );
}
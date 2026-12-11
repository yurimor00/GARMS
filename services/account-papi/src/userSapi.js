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

/** PreferenciasUtilizador / PreferenciasEstilo: basta ter a lista de estilos para não serem lixo. */
function preferenciasValidas(corpo) {
  return Array.isArray(corpo?.estilos);
}

const caminhoUtilizador = (idUtilizador) => `/users/${encodeURIComponent(idUtilizador)}`;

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

  /** 200 com preferências → preferências; 404 → null; resto → 503. */
  function preferenciasOuNull(operacao, resposta) {
    if (resposta.estado === 200 && preferenciasValidas(resposta.corpo)) return resposta.corpo;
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

    /**
     * PER-01 (nome) e PER-02 (fotoPerfil): PATCH /users/{idUtilizador} só com os campos enviados →
     * UtilizadorRegisto ou null.
     */
    async alterar(idUtilizador, { nome, fotoPerfil }) {
      const corpo = {};
      if (nome !== undefined) corpo.nome = nome;
      if (fotoPerfil !== undefined) corpo.fotoPerfil = fotoPerfil;
      const resposta = await cliente.pedido('PATCH', caminhoUtilizador(idUtilizador), { corpo });
      return utilizadorOuNull('PATCH /users/{idUtilizador}', resposta);
    },

    /**
     * PER-08: DELETE /users/{idUtilizador} → true (204, apagado), false (404, já não existia).
     * O CASCADE de dw_principal apaga o resto dos dados da pessoa.
     */
    async eliminar(idUtilizador) {
      const resposta = await cliente.pedido('DELETE', caminhoUtilizador(idUtilizador));
      if (resposta.estado === 204) return true;
      if (resposta.estado === 404) return false;
      throw respostaInesperada(SERVICO, 'DELETE /users/{idUtilizador}', resposta);
    },

    /** PER-04: GET /users/{idUtilizador}/preferences → PreferenciasUtilizador ou null. */
    async obterPreferencias(idUtilizador) {
      const resposta = await cliente.pedido('GET', `${caminhoUtilizador(idUtilizador)}/preferences`);
      return preferenciasOuNull('GET /users/{idUtilizador}/preferences', resposta);
    },

    /** PER-05: PUT /users/{idUtilizador}/preferences → PreferenciasEstilo guardadas ou null. */
    async substituirEstilos(idUtilizador, { estilos, priorizarFavorito, evitarRepeticao, aprenderComUso }) {
      const resposta = await cliente.pedido('PUT', `${caminhoUtilizador(idUtilizador)}/preferences`, {
        corpo: { estilos, priorizarFavorito, evitarRepeticao, aprenderComUso },
      });
      return preferenciasOuNull('PUT /users/{idUtilizador}/preferences', resposta);
    },

    /** PER-06 (e SUG-05): PATCH /users/{idUtilizador}/preferences → PreferenciasUtilizador ou null. */
    async alterarPreferencias(idUtilizador, campos) {
      const resposta = await cliente.pedido('PATCH', `${caminhoUtilizador(idUtilizador)}/preferences`, {
        corpo: campos,
      });
      return preferenciasOuNull('PATCH /users/{idUtilizador}/preferences', resposta);
    },
  };
}
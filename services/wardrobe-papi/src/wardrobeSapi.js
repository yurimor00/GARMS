// Cliente da Wardrobe SAPI (contracts/wardrobe-sapi.yaml 1.0.1). É o único ficheiro da Wardrobe PAPI que
// conhece os caminhos e os estados HTTP da Wardrobe SAPI: as regras (src/pecas.js) só veem funções que
// devolvem peças, null ou erros do contrato da PAPI.
//
// Estados previstos pelo contrato → resultado. Os outros (401 chave errada, 5xx, 422 a dados que a PAPI
// já validou, resposta sem o formato esperado) → 503 SERVICO_INDISPONIVEL, com o detalhe no log.
// Exceção: o 422 por categoria ou etiqueta INEXISTENTE é um erro do utilizador (a PAPI só valida o
// formato; a existência é a SAPI que confirma), por isso passa tal como veio.
import { ErroApi, criarClienteInterno, respostaInesperada, validacao } from '@garms/common';

const SERVICO = 'wardrobe-sapi';

// Campos cujo 422 da SAPI quer dizer «não existe no catálogo» (erro do utilizador, não da PAPI)
const CAMPOS_DE_REFERENCIA = new Set(['idCategoria', 'etiquetasMeteo']);

const inteiroNaoNegativo = (valor) => Number.isSafeInteger(valor) && valor >= 0;
const pecaValida = (corpo) => Number.isSafeInteger(corpo?.idPeca) && corpo.idPeca >= 1;

/** 422 da SAPI só com campos de referência → o mesmo 422 para fora; senão é avaria (503). */
function referenciaInexistente(resposta) {
  const campos = resposta.corpo?.campos;
  if (
    resposta.estado === 422 &&
    Array.isArray(campos) &&
    campos.length > 0 &&
    campos.every((c) => CAMPOS_DE_REFERENCIA.has(c?.campo))
  ) {
    return validacao(campos.map(({ campo, erro }) => ({ campo, erro })));
  }
  return null;
}

/** 404 FOTO_INVALIDA da SAPI (foto fora da pasta do utilizador) → o mesmo erro do contrato da PAPI. */
function fotoInvalida(resposta) {
  if (resposta.estado === 404 && resposta.corpo?.codigo === 'FOTO_INVALIDA') {
    return new ErroApi(404, 'FOTO_INVALIDA', 'Foto inexistente ou de outro utilizador');
  }
  return null;
}

/**
 * @param {{ url: string, chaveInterna: string, timeoutMs?: number, fetch?: typeof fetch }} opcoes
 *   url: WARDROBE_SAPI_URL (ex.: http://wardrobe-sapi:3002/api/v1)
 */
export function criarClienteWardrobeSapi({ url, chaveInterna, timeoutMs, fetch }) {
  const cliente = criarClienteInterno({ servico: SERVICO, url, chaveInterna, timeoutMs, fetch });
  const caminhoPeca = (idPeca) => `/pieces/${encodeURIComponent(idPeca)}`;

  return {
    /** GET /stats → { pecas, conjuntos, usos, favoritos: { pecas, conjuntos } } */
    async contadores(idUtilizador) {
      const resposta = await cliente.pedido('GET', '/stats', { consulta: { idUtilizador } });
      const c = resposta.corpo;
      const valido =
        resposta.estado === 200 &&
        [c?.pecas, c?.conjuntos, c?.usos, c?.favoritos?.pecas, c?.favoritos?.conjuntos].every(inteiroNaoNegativo);
      if (!valido) throw respostaInesperada(SERVICO, 'GET /stats', resposta);
      return {
        pecas: c.pecas,
        conjuntos: c.conjuntos,
        usos: c.usos,
        favoritos: { pecas: c.favoritos.pecas, conjuntos: c.favoritos.conjuntos },
      };
    },

    /**
     * GET /pieces → { itens: PecaResumo[], total } (total do X-Total-Count).
     * @param {number} idUtilizador
     * @param {Record<string, string | number | boolean>} filtros já validados (q, idCategoria, …, page, size)
     */
    async listarPecas(idUtilizador, filtros) {
      const resposta = await cliente.pedido('GET', '/pieces', { consulta: { ...filtros, idUtilizador } });
      // Sem o cabeçalho, Number(null) daria 0: confirma-se que veio e que é só algarismos
      const cabecalhoTotal = resposta.cabecalhos?.get('x-total-count');
      const total = /^\d+$/.test(cabecalhoTotal ?? '') ? Number(cabecalhoTotal) : NaN;
      const valido = resposta.estado === 200 && Array.isArray(resposta.corpo?.items) && inteiroNaoNegativo(total);
      if (!valido) throw respostaInesperada(SERVICO, 'GET /pieces', resposta);
      return { itens: resposta.corpo.items, total };
    },

    /** GET /pieces/{idPeca} → PecaRegisto (também eliminadas), ou null se não existir ou não for do utilizador. */
    async obterPeca(idUtilizador, idPeca) {
      const resposta = await cliente.pedido('GET', caminhoPeca(idPeca), { consulta: { idUtilizador } });
      if (resposta.estado === 200 && pecaValida(resposta.corpo)) return resposta.corpo;
      if (resposta.estado === 404) return null;
      throw respostaInesperada(SERVICO, 'GET /pieces/{idPeca}', resposta);
    },

    /** POST /pieces → PecaRegisto criada. 404 FOTO_INVALIDA e 422 de referência passam para fora. */
    async criarPeca(idUtilizador, dados) {
      const resposta = await cliente.pedido('POST', '/pieces', { corpo: { ...dados, idUtilizador } });
      if (resposta.estado === 201 && pecaValida(resposta.corpo)) return resposta.corpo;
      throw fotoInvalida(resposta) ?? referenciaInexistente(resposta) ?? respostaInesperada(SERVICO, 'POST /pieces', resposta);
    },

    /**
     * PATCH /pieces/{idPeca} → PecaRegisto alterada, ou null se não existir ou não for do utilizador.
     * 404 FOTO_INVALIDA e 422 de referência passam para fora.
     */
    async alterarPeca(idUtilizador, idPeca, alteracoes) {
      const resposta = await cliente.pedido('PATCH', caminhoPeca(idPeca), { consulta: { idUtilizador }, corpo: alteracoes });
      if (resposta.estado === 200 && pecaValida(resposta.corpo)) return resposta.corpo;
      const erro = fotoInvalida(resposta) ?? referenciaInexistente(resposta);
      if (erro) throw erro;
      if (resposta.estado === 404) return null;
      throw respostaInesperada(SERVICO, 'PATCH /pieces/{idPeca}', resposta);
    },
  };
}

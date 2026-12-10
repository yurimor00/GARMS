// Cliente da Wardrobe PAPI (contracts/wardrobe-papi.yaml 1.0.2):
// - GET /summary (ACC-04): os contadores do GET /me;
// - GET /favourites/summary (PER-04): o resumo dos favoritos do GET /me/preferences (SCRUM-124);
// - as peças (WDB-01, WDB-03 a WDB-06, ADD-02) e os conjuntos (OTF-01 a OTF-06), que a EAPI
//   encaminha com o utilizador autenticado (req.idUtilizador).
//
// Dois tempos limite:
// - contadores (2 s): são secundários e o /me não deve esperar por eles. Quem decide que o /me continua
//   sem contadores (contadores: null) é a rota, não o cliente;
// - peças e conjuntos (5 s): o pedido é a própria página, por isso espera-se mais antes de desistir.
// - fotos (20 s): o upload (ADD-01) leva até 5 MB e passa pela PAPI, pela SAPI (sharp) e pelo Supabase.
//
// Os 404 (NAO_ENCONTRADO, FOTO_INVALIDA, PECA_INVALIDA) e os 422 (VALIDACAO, com campos) da
// Wardrobe PAPI são do utilizador e passam para a app tal como vieram: o formato Erro e os códigos são
// os mesmos nos dois contratos. No POST /photos passam também o 413 FICHEIRO_GRANDE e o 415
// FORMATO_INVALIDO. Tudo o resto que o contrato não prevê (401 da chave interna, 5xx, corpo estranho)
// é 503.
import { ErroApi, criarClienteInterno, respostaInesperada } from '@garms/common';

const SERVICO = 'wardrobe-papi';
export const TIMEOUT_CONTADORES_MS = 2000;
export const TIMEOUT_PECAS_MS = 5000;
export const TIMEOUT_FOTOS_MS = 20000;
// A exportação (PER-07) lê tudo do utilizador e a Wardrobe SAPI assina os links de todas as fotos
export const TIMEOUT_EXPORTACAO_MS = 20000;

// Filtros do WDB-01 e OTF-01 que a EAPI aceita (contracts/openapi.yaml). Quem os valida é a Wardrobe PAPI.
export const FILTROS_PECAS = ['q', 'idCategoria', 'estacao', 'corNome', 'favorita', 'page', 'size'];
export const FILTROS_CONJUNTOS = ['codigoEstilo', 'conjuntoFavorito', 'page', 'size'];

const contadorValido = (valor) => Number.isSafeInteger(valor) && valor >= 0;
const ehObjeto = (valor) => typeof valor === 'object' && valor !== null && !Array.isArray(valor);
const pecaValida = (corpo) => ehObjeto(corpo) && Number.isSafeInteger(corpo.idPeca) && corpo.idPeca >= 1;
const conjuntoValido = (corpo) => ehObjeto(corpo) && Number.isSafeInteger(corpo.idConjunto) && corpo.idConjunto >= 1;
const fotoValida = (corpo) => typeof corpo?.foto === 'string' && typeof corpo?.url === 'string';

/**
 * @param {{
 *   url: string, chaveInterna: string,
 *   timeoutContadoresMs?: number, timeoutPecasMs?: number, timeoutFotosMs?: number, timeoutExportacaoMs?: number,
 *   fetch?: typeof fetch,
 * }} opcoes
 *   url: WARDROBE_PAPI_URL (ex.: http://wardrobe-papi:3006/api/v1)
 */
export function criarClienteWardrobePapi({
  url,
  chaveInterna,
  timeoutContadoresMs = TIMEOUT_CONTADORES_MS,
  timeoutPecasMs = TIMEOUT_PECAS_MS,
  timeoutFotosMs = TIMEOUT_FOTOS_MS,
  timeoutExportacaoMs = TIMEOUT_EXPORTACAO_MS,
  fetch,
}) {
  const contadores = criarClienteInterno({ servico: SERVICO, url, chaveInterna, timeoutMs: timeoutContadoresMs, fetch });
  const pecas = criarClienteInterno({ servico: SERVICO, url, chaveInterna, timeoutMs: timeoutPecasMs, fetch });
  const fotos = criarClienteInterno({ servico: SERVICO, url, chaveInterna, timeoutMs: timeoutFotosMs, fetch });
  const exportacao = criarClienteInterno({ servico: SERVICO, url, chaveInterna, timeoutMs: timeoutExportacaoMs, fetch });

  /**
   * Pedido de uma peça ou conjunto em nome do utilizador. Devolve a resposta se o estado for o esperado
   * e o corpo passar na verificação; senão lança o erro certo (404/422 do utilizador ou 503).
   */
  async function pedidoWardrobe(metodo, caminho, operacao, { estadoOk, corpoValido = ehObjeto, ...opcoes }) {
    const resposta = await pecas.pedido(metodo, caminho, opcoes);
    if (resposta.estado === estadoOk && corpoValido(resposta.corpo)) return resposta;
    throw erroDaWardrobePapi(operacao, resposta);
  }

  const caminhoPeca = (idPeca) => `/pieces/${encodeURIComponent(idPeca)}`;
  const caminhoConjunto = (idConjunto) => `/outfits/${encodeURIComponent(idConjunto)}`;

  return {
    /**
     * GET /summary com X-User-Id: contadores do utilizador autenticado.
     * @param {number} idUtilizador vem sempre da autenticação (req.idUtilizador)
     * @returns {Promise<{ pecas: number, conjuntos: number, usos: number }>} só os três campos do contrato
     */
    async obterContadores(idUtilizador) {
      const resposta = await contadores.pedido('GET', '/summary', { idUtilizador });
      const { estado, corpo } = resposta;
      if (estado === 200 && [corpo?.pecas, corpo?.conjuntos, corpo?.usos].every(contadorValido)) {
        return { pecas: corpo.pecas, conjuntos: corpo.conjuntos, usos: corpo.usos };
      }
      throw respostaInesperada(SERVICO, 'GET /summary', resposta);
    },

    /**
     * PER-04: GET /favourites/summary com X-User-Id. Secundário como os contadores (mesmo tempo limite
     * curto): quem decide que a página continua sem ele (favoritos: null) é a rota.
     * @returns {Promise<{ pecas: number, conjuntos: number }>}
     */
    async obterResumoFavoritos(idUtilizador) {
      const resposta = await contadores.pedido('GET', '/favourites/summary', { idUtilizador });
      const { estado, corpo } = resposta;
      if (estado === 200 && [corpo?.pecas, corpo?.conjuntos].every(contadorValido)) {
        return { pecas: corpo.pecas, conjuntos: corpo.conjuntos };
      }
      throw respostaInesperada(SERVICO, 'GET /favourites/summary', resposta);
    },

    /**
     * PER-07: GET /export → { pecas, conjuntos, historico, eventos } do utilizador (ExportacaoGuardaRoupa).
     * Tudo ou nada: sem as quatro listas é 503 (uma exportação RGPD incompleta enganaria a pessoa).
     */
    async exportar(idUtilizador) {
      const resposta = await exportacao.pedido('GET', '/export', { idUtilizador });
      const c = resposta.corpo;
      if (resposta.estado === 200 && [c?.pecas, c?.conjuntos, c?.historico, c?.eventos].every(Array.isArray)) {
        return { pecas: c.pecas, conjuntos: c.conjuntos, historico: c.historico, eventos: c.eventos };
      }
      throw respostaInesperada(SERVICO, 'GET /export', resposta);
    },

    /**
     * WDB-01: GET /pieces. Só passam os filtros do contrato (FILTROS_PECAS); os outros são ignorados.
     * @param {number} idUtilizador
     * @param {Record<string, unknown>} filtros normalmente o req.query
     * @returns {Promise<{ itens: object[], total: number }>} total = X-Total-Count da Wardrobe PAPI
     */
    async listarPecas(idUtilizador, filtros = {}) {
      const consulta = {};
      for (const nome of FILTROS_PECAS) {
        if (filtros[nome] !== undefined) consulta[nome] = filtros[nome];
      }
      const operacao = 'GET /pieces';
      const resposta = await pecas.pedido('GET', '/pieces', {
        idUtilizador,
        consulta: Object.keys(consulta).length ? consulta : undefined,
      });
      const total = Number(resposta.cabecalhos?.get('X-Total-Count') ?? NaN);
      if (resposta.estado === 200 && Array.isArray(resposta.corpo?.items) && contadorValido(total)) {
        return { itens: resposta.corpo.items, total };
      }
      throw erroDaWardrobePapi(operacao, resposta);
    },

    /**
     * ADD-01: POST /photos. A EAPI não abre o ficheiro: reencaminha o multipart tal como veio do browser
     * (bytes e Content-Type com o boundary) e quem o valida é a Wardrobe PAPI.
     * @param {number} idUtilizador
     * @param {{ dados: Uint8Array, tipo: string }} multipart
     * @returns {Promise<{ foto: string, url: string }>} Foto do contrato
     */
    async enviarFoto(idUtilizador, multipart) {
      const resposta = await fotos.pedido('POST', '/photos', { idUtilizador, bruto: multipart });
      if (resposta.estado === 201 && fotoValida(resposta.corpo)) {
        return { foto: resposta.corpo.foto, url: resposta.corpo.url };
      }
      throw erroDaWardrobePapi('POST /photos', resposta, [413, 415]);
    },

    /**
     * ADD-02: POST /pieces. A Wardrobe PAPI devolve a Peca inteira; a EAPI responde só a PecaCriada
     * (contracts/openapi.yaml, createPiece).
     * @returns {Promise<{ idPeca: number, estadoFoto: string }>}
     */
    async criarPeca(idUtilizador, peca) {
      const { corpo } = await pedidoWardrobe('POST', '/pieces', 'POST /pieces', {
        idUtilizador,
        corpo: peca,
        estadoOk: 201,
        corpoValido: (c) => pecaValida(c) && typeof c.estadoFoto === 'string',
      });
      return { idPeca: corpo.idPeca, estadoFoto: corpo.estadoFoto };
    },

    /** WDB-03: GET /pieces/{idPeca}. @returns {Promise<object>} Peca (inclui usos) */
    async obterPeca(idUtilizador, idPeca) {
      const { corpo } = await pedidoWardrobe('GET', caminhoPeca(idPeca), 'GET /pieces/{idPeca}', {
        idUtilizador,
        estadoOk: 200,
        corpoValido: pecaValida,
      });
      return corpo;
    },

    /** WDB-04: PATCH /pieces/{idPeca} (só os campos enviados). @returns {Promise<object>} Peca */
    async alterarPeca(idUtilizador, idPeca, alteracoes) {
      const { corpo } = await pedidoWardrobe('PATCH', caminhoPeca(idPeca), 'PATCH /pieces/{idPeca}', {
        idUtilizador,
        corpo: alteracoes,
        estadoOk: 200,
        corpoValido: pecaValida,
      });
      return corpo;
    },

    /** WDB-06: DELETE /pieces/{idPeca} (eliminação lógica). */
    async eliminarPeca(idUtilizador, idPeca) {
      await pedidoWardrobe('DELETE', caminhoPeca(idPeca), 'DELETE /pieces/{idPeca}', {
        idUtilizador,
        estadoOk: 204,
        corpoValido: () => true,
      });
    },

    /**
     * WDB-05: PUT /pieces/{idPeca}/favourite (idempotente).
     * @param {unknown} corpoFavorita o corpo do pedido ({ favorita }), validado pela Wardrobe PAPI
     * @returns {Promise<{ favorita: boolean }>}
     */
    async marcarPecaFavorita(idUtilizador, idPeca, corpoFavorita) {
      const { corpo } = await pedidoWardrobe('PUT', `${caminhoPeca(idPeca)}/favourite`, 'PUT /pieces/{idPeca}/favourite', {
        idUtilizador,
        corpo: corpoFavorita,
        estadoOk: 200,
        corpoValido: (c) => typeof c?.favorita === 'boolean',
      });
      return { favorita: corpo.favorita };
    },

    /**
     * OTF-01: GET /outfits. Só passam os filtros do contrato (FILTROS_CONJUNTOS).
     * @param {number} idUtilizador
     * @param {Record<string, unknown>} filtros normalmente o req.query
     * @returns {Promise<{ itens: object[], total: number }>} total = X-Total-Count da Wardrobe PAPI
     */
    async listarConjuntos(idUtilizador, filtros = {}) {
      const consulta = {};
      for (const nome of FILTROS_CONJUNTOS) {
        if (filtros[nome] !== undefined) consulta[nome] = filtros[nome];
      }
      const operacao = 'GET /outfits';
      const resposta = await pecas.pedido('GET', '/outfits', {
        idUtilizador,
        consulta: Object.keys(consulta).length ? consulta : undefined,
      });
      const total = Number(resposta.cabecalhos?.get('X-Total-Count') ?? NaN);
      if (resposta.estado === 200 && Array.isArray(resposta.corpo?.items) && contadorValido(total)) {
        return { itens: resposta.corpo.items, total };
      }
      throw erroDaWardrobePapi(operacao, resposta);
    },

    /** OTF-02: GET /outfits/{idConjunto}. @returns {Promise<object>} Conjunto */
    async obterConjunto(idUtilizador, idConjunto) {
      const { corpo } = await pedidoWardrobe('GET', caminhoConjunto(idConjunto), 'GET /outfits/{idConjunto}', {
        idUtilizador,
        estadoOk: 200,
        corpoValido: conjuntoValido,
      });
      return corpo;
    },

    /** OTF-03: POST /outfits. @returns {Promise<object>} Conjunto criado */
    async criarConjunto(idUtilizador, dados) {
      const { corpo } = await pedidoWardrobe('POST', '/outfits', 'POST /outfits', {
        idUtilizador,
        corpo: dados,
        estadoOk: 201,
        corpoValido: conjuntoValido,
      });
      return corpo;
    },

    /** HIS-01: POST /wear-logs. @returns {Promise<{ idRegistoUso: number }>} */
    async registarUso(idUtilizador, dados) {
      const { corpo } = await pedidoWardrobe('POST', '/wear-logs', 'POST /wear-logs', {
        idUtilizador,
        corpo: dados,
        estadoOk: 201,
        corpoValido: (c) => ehObjeto(c) && Number.isSafeInteger(c.idRegistoUso) && c.idRegistoUso >= 1,
      });
      return corpo;
    },  

    /** HIS-02: GET /wear-logs?from&to. @returns {Promise<object[]>} RegistoUso[] */
    async listarRegistosUso(idUtilizador, periodo = {}) {
      const { corpo } = await pedidoWardrobe('GET', '/wear-logs', 'GET /wear-logs', {
        idUtilizador,
        consulta: Object.keys(periodo).length ? periodo : undefined,
        estadoOk: 200,
        corpoValido: Array.isArray,
      });
      return corpo;
    },
    
    /** HIS-03: GET /wear-logs/stats?periodo. @returns {Promise<object>} Estatisticas */
    async obterEstatisticasUso(idUtilizador, periodo) {
      const { corpo } = await pedidoWardrobe('GET', '/wear-logs/stats', 'GET /wear-logs/stats', {
        idUtilizador,
        consulta: periodo === undefined ? undefined : { periodo },
        estadoOk: 200,
        corpoValido: (c) => Array.isArray(c?.maisUsadas) && Array.isArray(c?.menosUsadas),
      });
      return corpo;
    },
    
    /** OTF-04: PATCH /outfits/{idConjunto}. @returns {Promise<object>} Conjunto alterado */
    async alterarConjunto(idUtilizador, idConjunto, alteracoes) {
      const { corpo } = await pedidoWardrobe('PATCH', caminhoConjunto(idConjunto), 'PATCH /outfits/{idConjunto}', {
        idUtilizador,
        corpo: alteracoes,
        estadoOk: 200,
        corpoValido: conjuntoValido,
      });
      return corpo;
    },

    /** OTF-05: DELETE /outfits/{idConjunto}. */
    async eliminarConjunto(idUtilizador, idConjunto) {
      await pedidoWardrobe('DELETE', caminhoConjunto(idConjunto), 'DELETE /outfits/{idConjunto}', {
        idUtilizador,
        estadoOk: 204,
        corpoValido: () => true,
      });
    },

    /** OTF-06: PUT /outfits/{idConjunto}/favourite. @returns {Promise<{ conjuntoFavorito: boolean }>} */
    async marcarConjuntoFavorito(idUtilizador, idConjunto, corpoFavorito) {
      const { corpo } = await pedidoWardrobe(
        'PUT',
        `${caminhoConjunto(idConjunto)}/favourite`,
        'PUT /outfits/{idConjunto}/favourite',
        {
          idUtilizador,
          corpo: corpoFavorito,
          estadoOk: 200,
          corpoValido: (c) => typeof c?.conjuntoFavorito === 'boolean',
        },
      );
      return { conjuntoFavorito: corpo.conjuntoFavorito };
    },
  };
}

/**
 * 404 e 422 com um Erro bem formado passam para a app (são do utilizador: recurso que não existe ou
 * não é dele, peça inválida, dados inválidos). O resto é 503, com a causa para o log.
 * @param {number[]} [estadosDoUtilizador] os estados que passam (no POST /photos: 413 e 415)
 */
function erroDaWardrobePapi(operacao, resposta, estadosDoUtilizador = [404, 422]) {
  const { estado, corpo } = resposta;
  const erroBemFormado = typeof corpo?.codigo === 'string' && typeof corpo?.mensagem === 'string';
  if (estadosDoUtilizador.includes(estado) && erroBemFormado) {
    const campos = estado === 422 && Array.isArray(corpo.campos) ? corpo.campos : undefined;
    return new ErroApi(estado, corpo.codigo, corpo.mensagem, campos);
  }
  return respostaInesperada(SERVICO, operacao, resposta);
}
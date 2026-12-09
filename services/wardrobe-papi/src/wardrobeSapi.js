// Cliente da Wardrobe SAPI (contracts/wardrobe-sapi.yaml 1.0.1). É o único ficheiro da Wardrobe PAPI que
// conhece os caminhos e os estados HTTP da Wardrobe SAPI: as regras (src/pecas.js) só veem funções que
// devolvem peças, null ou erros do contrato da PAPI.
//
// Estados previstos pelo contrato → resultado. Os outros (401 chave errada, 5xx, 422 a dados que a PAPI
// já validou, resposta sem o formato esperado) → 503 SERVICO_INDISPONIVEL, com o detalhe no log.
// Exceção: o 422 por categoria ou etiqueta INEXISTENTE é um erro do utilizador (a PAPI só valida o
// formato; a existência é a SAPI que confirma), por isso passa tal como veio.
// Também passam tal como vêm o 413 FICHEIRO_GRANDE e o 415 FORMATO_INVALIDO do POST /photos.
import {
  ErroApi,
  FORMATOS_IMAGEM,
  criarClienteInterno,
  ficheiroGrande,
  formatoInvalido,
  respostaInesperada,
  validacao,
} from '@garms/common';

const SERVICO = 'wardrobe-sapi';
// Enviar uma foto (até 5 MB) e esperar que a SAPI a reduza, gere a miniatura e a grave no Supabase demora
// mais do que um pedido JSON: tempo limite próprio, só para este pedido
export const TIMEOUT_FOTOS_MS = 15000;
// A exportação (PER-07) lê tudo do utilizador e assina os links de todas as fotos: também demora mais
export const TIMEOUT_EXPORTACAO_MS = 15000;

// Campos cujo 422 da SAPI quer dizer «não existe no catálogo» (erro do utilizador, não da PAPI)
const CAMPOS_DE_REFERENCIA = new Set(['idCategoria', 'etiquetasMeteo']);

const inteiroNaoNegativo = (valor) => Number.isSafeInteger(valor) && valor >= 0;
const pecaValida = (corpo) => Number.isSafeInteger(corpo?.idPeca) && corpo.idPeca >= 1;
const conjuntoValido = (corpo) => Number.isSafeInteger(corpo?.idConjunto) && corpo.idConjunto >= 1;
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

/** 413 e 415 da SAPI ao POST /photos → os mesmos erros do contrato da PAPI. */
function imagemRecusada(resposta) {
  if (resposta.estado === 413 && resposta.corpo?.codigo === 'FICHEIRO_GRANDE') return ficheiroGrande();
  if (resposta.estado === 415 && resposta.corpo?.codigo === 'FORMATO_INVALIDO') return formatoInvalido();
  return null;
}

/**
 * @param {{ url: string, chaveInterna: string, timeoutMs?: number, timeoutFotosMs?: number, fetch?: typeof fetch }} opcoes
 *   url: WARDROBE_SAPI_URL (ex.: http://wardrobe-sapi:3002/api/v1)
 */
export function criarClienteWardrobeSapi({ url, chaveInterna, timeoutMs, timeoutFotosMs = TIMEOUT_FOTOS_MS, fetch }) {
  const cliente = criarClienteInterno({ servico: SERVICO, url, chaveInterna, timeoutMs, fetch });
  const clienteFotos = criarClienteInterno({ servico: SERVICO, url, chaveInterna, timeoutMs: timeoutFotosMs, fetch });
  const clienteExportacao = criarClienteInterno({
    servico: SERVICO,
    url,
    chaveInterna,
    timeoutMs: TIMEOUT_EXPORTACAO_MS,
    fetch,
  });
  const caminhoPeca = (idPeca) => `/pieces/${encodeURIComponent(idPeca)}`;
  const caminhoConjunto = (idConjunto) => `/outfits/${encodeURIComponent(idConjunto)}`;
  
  return {
    /**
     * ADD-01: POST /photos?tipo=peca → Foto { foto, url }. A imagem já foi lida e validada pela PAPI
     * (receberImagem); vai outra vez em multipart, no campo «ficheiro», e a SAPI volta a validá-la.
     * @param {number} idUtilizador
     * @param {{ bytes: Buffer, formato: 'jpeg' | 'png' | 'webp' }} imagem
     */
    async enviarFoto(idUtilizador, { bytes, formato }) {
      const { tipo, extensao } = FORMATOS_IMAGEM[formato];
      const formulario = new FormData();
      formulario.append('ficheiro', new Blob([bytes], { type: tipo }), `foto.${extensao}`);
      const resposta = await clienteFotos.pedido('POST', '/photos', { consulta: { idUtilizador, tipo: 'peca' }, formulario });
      const { foto, url: link } = resposta.corpo ?? {};
      if (resposta.estado === 201 && typeof foto === 'string' && typeof link === 'string') return { foto, url: link };
      throw imagemRecusada(resposta) ?? respostaInesperada(SERVICO, 'POST /photos', resposta);
    },

    /**
     * PER-08: DELETE /photos?idUtilizador= → apaga todas as fotos (peças e avatar) do utilizador no bucket.
     * Usado ao consumir user.deleted. Qualquer resposta que não seja 204 lança (o evento volta à fila).
     * Tempo limite das fotos: o Supabase pode ter de apagar muitos ficheiros.
     */
    async apagarFotosDoUtilizador(idUtilizador) {
      const resposta = await clienteFotos.pedido('DELETE', '/photos', { consulta: { idUtilizador } });
      if (resposta.estado !== 204) throw respostaInesperada(SERVICO, 'DELETE /photos', resposta);
    },

    /**
     * PER-07: GET /export → ExportacaoGuardaRoupa { pecas, conjuntos, historico, eventos } (tal como vem).
     * @param {number} idUtilizador
     */
    async exportar(idUtilizador) {
      const resposta = await clienteExportacao.pedido('GET', '/export', { consulta: { idUtilizador } });
      const c = resposta.corpo;
      const valido = resposta.estado === 200 && [c?.pecas, c?.conjuntos, c?.historico, c?.eventos].every(Array.isArray);
      if (!valido) throw respostaInesperada(SERVICO, 'GET /export', resposta);
      return { pecas: c.pecas, conjuntos: c.conjuntos, historico: c.historico, eventos: c.eventos };
    },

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

    /** POST /outfits → Conjunto criado. */
    async criarConjunto(idUtilizador, dados) {
      const resposta = await cliente.pedido('POST', '/outfits', { corpo: { ...dados, idUtilizador } });
      if ((resposta.estado === 201 || resposta.estado === 200) && conjuntoValido(resposta.corpo)) {
        return resposta.corpo;
      }
      throw respostaInesperada(SERVICO, 'POST /outfits', resposta);
    },

      /** POST /wear-logs (HIS-01) → RegistoUso criado, ou null se o conjunto não existir ou for de outra pessoa. */
    async registarUso(idUtilizador, dados) {
      const resposta = await cliente.pedido('POST', '/wear-logs', { corpo: { ...dados, idUtilizador } });
      const id = resposta.corpo?.idRegistoUso;
      if (resposta.estado === 201 && Number.isSafeInteger(id) && id >= 1) return resposta.corpo;
      if (resposta.estado === 404) return null;
      throw respostaInesperada(SERVICO, 'POST /wear-logs', resposta);
    },

    /** GET /wear-logs (HIS-02) → RegistoUso[] do utilizador entre desde e ate (inclusive). */
    async listarRegistosUso(idUtilizador, { desde, ate }) {
      const resposta = await cliente.pedido('GET', '/wear-logs', { consulta: { idUtilizador, from: desde, to: ate } });
      if (resposta.estado === 200 && Array.isArray(resposta.corpo)) return resposta.corpo;
      throw respostaInesperada(SERVICO, 'GET /wear-logs', resposta);
    },
    

    /** GET /wear-logs/aggregates (HIS-03) → { maisUsadas, menosUsadas } com os usos desde a data (inclusive). */
    async obterAgregadosUso(idUtilizador, desde) {
      const resposta = await cliente.pedido('GET', '/wear-logs/aggregates', { consulta: { idUtilizador, from: desde } });
      const { estado, corpo } = resposta;
      if (estado === 200 && Array.isArray(corpo?.maisUsadas) && Array.isArray(corpo?.menosUsadas)) {
        return { maisUsadas: corpo.maisUsadas, menosUsadas: corpo.menosUsadas };
      }
      throw respostaInesperada(SERVICO, 'GET /wear-logs/aggregates', resposta);
    },    

    /** GET /outfits → { itens: Conjunto[], total } (total do X-Total-Count). */
    async listarConjuntos(idUtilizador, filtros = {}) {
      const resposta = await cliente.pedido('GET', '/outfits', { consulta: { ...filtros, idUtilizador } });
      const cabecalhoTotal = resposta.cabecalhos?.get('x-total-count');
      const total = /^\d+$/.test(cabecalhoTotal ?? '') ? Number(cabecalhoTotal) : NaN;
      const valido = resposta.estado === 200 && Array.isArray(resposta.corpo?.items) && inteiroNaoNegativo(total);
      if (!valido) throw respostaInesperada(SERVICO, 'GET /outfits', resposta);
      return { itens: resposta.corpo.items, total };
    },

    /** GET /outfits/{idConjunto} → Conjunto, ou null se 404. */
    async obterConjunto(idUtilizador, idConjunto) {
      const resposta = await cliente.pedido('GET', caminhoConjunto(idConjunto), { consulta: { idUtilizador } });
      if (resposta.estado === 200 && conjuntoValido(resposta.corpo)) return resposta.corpo;
      if (resposta.estado === 404) return null;
      throw respostaInesperada(SERVICO, 'GET /outfits/{idConjunto}', resposta);
    },

    /** PATCH /outfits/{idConjunto} → Conjunto atualizado, ou null se 404. */
    async alterarConjunto(idUtilizador, idConjunto, alteracoes) {
      const resposta = await cliente.pedido('PATCH', caminhoConjunto(idConjunto), {
        consulta: { idUtilizador },
        corpo: alteracoes,
      });
      if (resposta.estado === 200 && conjuntoValido(resposta.corpo)) return resposta.corpo;
      if (resposta.estado === 404) return null;
      throw respostaInesperada(SERVICO, 'PATCH /outfits/{idConjunto}', resposta);
    },

    /** DELETE /outfits/{idConjunto} → true se eliminado (204/200), false se 404. */
    async eliminarConjunto(idUtilizador, idConjunto) {
      const resposta = await cliente.pedido('DELETE', caminhoConjunto(idConjunto), { consulta: { idUtilizador } });
      if (resposta.estado === 204 || resposta.estado === 200) return true;
      if (resposta.estado === 404) return false;
      throw respostaInesperada(SERVICO, 'DELETE /outfits/{idConjunto}', resposta);
    },

    /** PUT /outfits/{idConjunto}/favourite → { conjuntoFavorito }, ou null se 404. */
    async marcarConjuntoFavorito(idUtilizador, idConjunto, conjuntoFavorito) {
      const resposta = await cliente.pedido('PUT', `${caminhoConjunto(idConjunto)}/favourite`, {
        consulta: { idUtilizador },
        corpo: { conjuntoFavorito },
      });
      if (resposta.estado === 200 && typeof resposta.corpo?.conjuntoFavorito === 'boolean') {
        return { conjuntoFavorito: resposta.corpo.conjuntoFavorito };
      }
      if (resposta.estado === 404) return null;
      throw respostaInesperada(SERVICO, 'PUT /outfits/{idConjunto}/favourite', resposta);
    },
  };
}
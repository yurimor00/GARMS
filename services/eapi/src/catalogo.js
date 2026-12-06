// Cache do catálogo (WDB-02) em memória, 1 h. O CLAUDE.md permite memória neste caso: o catálogo quase
// não muda e é igual para todos, por isso não faz mal cada réplica ter a sua cópia durante uma hora.
//
// - Pedidos ao mesmo tempo com a cache vazia fazem um só pedido à Wardrobe SAPI (partilham a promessa).
// - Uma falha não fica guardada: o pedido seguinte tenta outra vez.
// - Se a Wardrobe SAPI falhar depois de a cópia expirar, devolve-se a cópia antiga em vez de um 503:
//   para a app, um catálogo com uma hora a mais é muito melhor do que um formulário sem categorias.

export const TTL_CATALOGO_MS = 60 * 60 * 1000;

/**
 * @param {{
 *   wardrobeSapi: { obterCatalogo: () => Promise<object> },
 *   ttlMs?: number,
 *   agora?: () => number,   para os testes
 *   logger?: import('pino').Logger,
 * }} opcoes
 */
export function criarCacheCatalogo({ wardrobeSapi, ttlMs = TTL_CATALOGO_MS, agora = Date.now, logger }) {
  let copia = null; // { catalogo, expiraEm }
  let emCurso = null;

  async function atualizar() {
    try {
      const catalogo = await wardrobeSapi.obterCatalogo();
      copia = { catalogo, expiraEm: agora() + ttlMs };
      return catalogo;
    } catch (erro) {
      if (copia) {
        logger?.warn({ causa: erro.causa ?? erro.message }, 'GET /catalog: Wardrobe SAPI falhou; a usar a cópia antiga');
        return copia.catalogo;
      }
      throw erro;
    }
  }

  return {
    /** @returns {Promise<object>} o Catalogo */
    async obter() {
      if (copia && agora() < copia.expiraEm) return copia.catalogo;
      // O .finally corre sempre depois de a promessa estar guardada (mesmo se a SAPI falhar de imediato)
      emCurso ??= atualizar().finally(() => {
        emCurso = null;
      });
      return emCurso;
    },
  };
}

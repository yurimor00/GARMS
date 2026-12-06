// Cliente da Wardrobe SAPI (contracts/wardrobe-sapi.yaml 1.0.1). Só o GET /catalog (WDB-02): é das poucas
// leituras que a EAPI faz diretamente a uma SAPI (regra 2: listas iguais para todos, sem regras de negócio).
// Não leva X-User-Id: o catálogo não é de ninguém.
import { criarClienteInterno, respostaInesperada } from '@garms/common';

const SERVICO = 'wardrobe-sapi';

/**
 * @param {{ url: string, chaveInterna: string, timeoutMs?: number, fetch?: typeof fetch }} opcoes
 *   url: WARDROBE_SAPI_URL (ex.: http://wardrobe-sapi:3002/api/v1)
 */
export function criarClienteWardrobeSapi({ url, chaveInterna, timeoutMs, fetch }) {
  const cliente = criarClienteInterno({ servico: SERVICO, url, chaveInterna, timeoutMs, fetch });

  return {
    /**
     * GET /catalog: categorias, estações, estilos e etiquetas meteorológicas.
     * @returns {Promise<{ categorias: object[], estacoes: string[], estilos: string[], etiquetasMeteo: object[] }>}
     *   só os quatro campos do schema Catalogo
     */
    async obterCatalogo() {
      const resposta = await cliente.pedido('GET', '/catalog');
      const { estado, corpo } = resposta;
      const listas = [corpo?.categorias, corpo?.estacoes, corpo?.estilos, corpo?.etiquetasMeteo];
      if (estado === 200 && listas.every(Array.isArray)) {
        const [categorias, estacoes, estilos, etiquetasMeteo] = listas;
        return { categorias, estacoes, estilos, etiquetasMeteo };
      }
      throw respostaInesperada(SERVICO, 'GET /catalog', resposta);
    },
  };
}

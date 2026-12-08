// Regras dos conjuntos na Wardrobe PAPI (contracts/wardrobe-papi.yaml). Não sabe nada de HTTP:
// recebe o cliente da Wardrobe SAPI e a publicação de eventos, e devolve conjuntos no formato do
// contrato da PAPI ou lança os erros do contrato.
import { ErroApi } from '@garms/common';

const CAMPOS_CONJUNTO = ['idConjunto', 'nome', 'codigoEstilo', 'conjuntoFavorito', 'pecas', 'usos'];

export const EVENTO_CONJUNTO = 'wardrobe.outfit.changed';
export const EVENTO_FAVORITO = 'wardrobe.favourite.changed';

function escolher(objeto, campos) {
  return Object.fromEntries(
    campos.filter((campo) => objeto[campo] !== undefined).map((campo) => [campo, objeto[campo]]),
  );
}

export const paraConjunto = (conjunto) => escolher(conjunto, CAMPOS_CONJUNTO);

export function dadosEventoConjunto(acao, conjunto) {
  return {
    acao,
    conjunto: {
      idConjunto: conjunto.idConjunto,
      nome: conjunto.nome,
      codigoEstilo: conjunto.codigoEstilo ?? null,
      conjuntoFavorito: Boolean(conjunto.conjuntoFavorito),
      pecas: (conjunto.pecas ?? []).map((p) => (typeof p === 'object' && p !== null ? p.idPeca : p)),
    },
  };
}

function conjuntoNaoEncontrado() {
  return new ErroApi(404, 'NAO_ENCONTRADO', 'Conjunto não encontrado.');
}

/**
 * @param {{
 *   wardrobeSapi: ReturnType<typeof import('./wardrobeSapi.js').criarClienteWardrobeSapi>,
 *   eventos: { publicarSemFalhar: (tipo: string, evento: object) => Promise<object | null> },
 * }} dependencias
 */
export function criarServicoConjuntos({ wardrobeSapi, eventos }) {
  /** Garante que todas as peças existem, pertencem ao utilizador e não estão eliminadas. */
  async function validarPossePecasAtivas(idUtilizador, idsPecas) {
    const { itens } = await wardrobeSapi.listarPecas(idUtilizador, {
      ids: idsPecas.join(','),
      page: 1,
      size: idsPecas.length,
    });
    const encontrados = new Set((itens ?? []).map((p) => p.idPeca));
    const todasValidas = idsPecas.every((id) => encontrados.has(id));
    if (!todasValidas) {
      throw new ErroApi(404, 'PECA_INVALIDA', 'Peça inexistente, eliminada ou de outro utilizador');
    }
  }

  return {
    /** OTF-01: lista conjuntos filtrados e paginados do utilizador. */
    async listar(idUtilizador, filtros) {
      const { itens, total } = await wardrobeSapi.listarConjuntos(idUtilizador, filtros);
      return { itens: itens.map(paraConjunto), total };
    },

    /** OTF-02: obtém um conjunto do utilizador ou lança 404 NAO_ENCONTRADO. */
    async obter(idUtilizador, idConjunto) {
      const conjunto = await wardrobeSapi.obterConjunto(idUtilizador, idConjunto);
      if (!conjunto) throw conjuntoNaoEncontrado();
      return paraConjunto(conjunto);
    },

    /** OTF-03: valida posse/estado das peças, cria o conjunto e publica wardrobe.outfit.changed. */
    async criar(idUtilizador, dados) {
      await validarPossePecasAtivas(idUtilizador, dados.pecas);
      const conjunto = await wardrobeSapi.criarConjunto(idUtilizador, dados);
      await eventos.publicarSemFalhar(EVENTO_CONJUNTO, {
        idUtilizador,
        data: dadosEventoConjunto('criada', conjunto),
      });
      return paraConjunto(conjunto);
    },

    /** OTF-04: altera campos do conjunto (validando peças se enviadas) e publica wardrobe.outfit.changed. */
    async alterar(idUtilizador, idConjunto, alteracoes) {
      if (alteracoes.pecas !== undefined) {
        await validarPossePecasAtivas(idUtilizador, alteracoes.pecas);
      }
      const conjunto = await wardrobeSapi.alterarConjunto(idUtilizador, idConjunto, alteracoes);
      if (!conjunto) throw conjuntoNaoEncontrado();
      await eventos.publicarSemFalhar(EVENTO_CONJUNTO, {
        idUtilizador,
        data: dadosEventoConjunto('alterada', conjunto),
      });
      return paraConjunto(conjunto);
    },

    /** OTF-05: elimina o conjunto e publica wardrobe.outfit.changed. */
    async eliminar(idUtilizador, idConjunto) {
      const eliminado = await wardrobeSapi.eliminarConjunto(idUtilizador, idConjunto);
      if (!eliminado) throw conjuntoNaoEncontrado();
      await eventos.publicarSemFalhar(EVENTO_CONJUNTO, {
        idUtilizador,
        data: { acao: 'eliminada', conjunto: { idConjunto } },
      });
    },

    /** OTF-06: marca/desmarca favorito (idempotente) e publica wardrobe.favourite.changed. */
    async marcarFavorito(idUtilizador, idConjunto, conjuntoFavorito) {
      const resultado = await wardrobeSapi.marcarConjuntoFavorito(idUtilizador, idConjunto, conjuntoFavorito);
      if (!resultado) throw conjuntoNaoEncontrado();
      await eventos.publicarSemFalhar(EVENTO_FAVORITO, {
        idUtilizador,
        data: { tipo: 'conjunto', idConjunto, conjuntoFavorito: resultado.conjuntoFavorito },
      });
      return { conjuntoFavorito: resultado.conjuntoFavorito };
    },
  };
}
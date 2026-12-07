// Regras dos conjuntos na Wardrobe PAPI (contracts/wardrobe-papi.yaml). Não sabe nada de HTTP:
// recebe o cliente da Wardrobe SAPI e a publicação de eventos, e devolve conjuntos no formato do
// contrato da PAPI ou lança os erros do contrato.
import { ErroApi } from '@garms/common';

const CAMPOS_CONJUNTO = ['idConjunto', 'nome', 'codigoEstilo', 'conjuntoFavorito', 'pecas', 'usos'];

export const EVENTO_CONJUNTO = 'wardrobe.outfit.changed';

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
      pecas: (conjunto.pecas ?? []).map((p) => p.idPeca),
    },
  };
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
  };
}
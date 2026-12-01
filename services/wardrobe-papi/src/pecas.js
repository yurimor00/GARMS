// Regras das peças na Wardrobe PAPI (contracts/wardrobe-papi.yaml). Não sabe nada de HTTP: recebe o
// cliente da Wardrobe SAPI e a publicação de eventos, e devolve peças no formato do contrato da PAPI ou
// lança os erros do contrato.
//
// Regras desta camada (as da SAPI são só formato e posse):
// - o dono vem sempre do X-User-Id (nunca do corpo do pedido);
// - uma peça eliminada (eliminadaData preenchida) é «não encontrada» para o utilizador: 404 ao abrir,
//   editar, marcar como favorita ou voltar a eliminar. Na SAPI continua a existir, porque o histórico
//   e os conjuntos precisam dela (decisão do SCRUM-121);
// - as respostas não levam os campos internos da SAPI (idUtilizador, foto, eliminadaData).
import { naoEncontrado } from '@garms/common';

// Campos de PecaResumo e de Peca do contrato da PAPI (o que sai para a EAPI)
const CAMPOS_RESUMO = ['idPeca', 'nome', 'categoria', 'estacao', 'corNome', 'corCodigo', 'miniaturaUrl', 'favorita'];
const CAMPOS_PECA = [...CAMPOS_RESUMO, 'fotoUrl', 'estadoFoto', 'etiquetasMeteo', 'dataCriado', 'usos'];

function escolher(objeto, campos) {
  return Object.fromEntries(campos.filter((campo) => objeto[campo] !== undefined).map((campo) => [campo, objeto[campo]]));
}

export const paraResumo = (peca) => escolher(peca, CAMPOS_RESUMO);
export const paraPeca = (peca) => escolher(peca, CAMPOS_PECA);

/**
 * @param {{
 *   wardrobeSapi: ReturnType<typeof import('./wardrobeSapi.js').criarClienteWardrobeSapi>,
 *   eventos: { publicarSemFalhar: (tipo: string, evento: object) => Promise<object | null> },
 * }} dependencias
 */
export function criarServicoPecas({ wardrobeSapi }) {
  /** PecaRegisto da SAPI, ou 404 se não existir, não for do utilizador ou estiver eliminada. */
  async function pecaAtiva(idUtilizador, idPeca) {
    const peca = await wardrobeSapi.obterPeca(idUtilizador, idPeca);
    if (!peca || peca.eliminadaData) throw naoEncontrado();
    return peca;
  }

  return {
    /** WDB-01: lista paginada (a SAPI já só devolve as não eliminadas do utilizador). */
    async listar(idUtilizador, filtros) {
      const { itens, total } = await wardrobeSapi.listarPecas(idUtilizador, filtros);
      return { itens: itens.map(paraResumo), total };
    },

    /** WDB-03: detalhe de uma peça ativa do utilizador. */
    async obter(idUtilizador, idPeca) {
      return paraPeca(await pecaAtiva(idUtilizador, idPeca));
    },
  };
}

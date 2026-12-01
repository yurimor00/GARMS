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

// Eventos publicados (folha de endpoints, separador «Eventos e WebSocket»)
export const EVENTO_PECA = 'wardrobe.piece.changed';
export const EVENTO_FAVORITO = 'wardrobe.favourite.changed';

/**
 * data do wardrobe.piece.changed: { acao, peca: { idPeca, idCategoria, estacao[], corNome, etiquetasMeteo[], favorita } }.
 * Leva o estado atual da peça (não só «mudou»): a ordem só é garantida dentro de uma fila, por isso o
 * consumidor guarda a versão mais recente. As etiquetas vão só com os ids.
 */
export function dadosEventoPeca(acao, peca) {
  return {
    acao,
    peca: {
      idPeca: peca.idPeca,
      idCategoria: peca.categoria?.idCategoria,
      estacao: peca.estacao,
      corNome: peca.corNome,
      etiquetasMeteo: (peca.etiquetasMeteo ?? []).map((e) => e.idEtiquetaMeteorologica),
      favorita: peca.favorita,
    },
  };
}

/**
 * @param {{
 *   wardrobeSapi: ReturnType<typeof import('./wardrobeSapi.js').criarClienteWardrobeSapi>,
 *   eventos: { publicarSemFalhar: (tipo: string, evento: object) => Promise<object | null> },
 * }} dependencias
 */
export function criarServicoPecas({ wardrobeSapi, eventos }) {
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

    /**
     * ADD-02: grava a peça (o dono é o do X-User-Id) e publica wardrobe.piece.changed (criada).
     * Se o evento falhar, a peça fica gravada na mesma (publicarSemFalhar regista o erro no log).
     */
    async criar(idUtilizador, dados) {
      const peca = await wardrobeSapi.criarPeca(idUtilizador, dados);
      await eventos.publicarSemFalhar(EVENTO_PECA, { idUtilizador, data: dadosEventoPeca('criada', peca) });
      return paraPeca(peca);
    },

    /** WDB-04: edita uma peça ativa (só os campos enviados) e publica wardrobe.piece.changed (alterada). */
    async alterar(idUtilizador, idPeca, alteracoes) {
      await pecaAtiva(idUtilizador, idPeca);
      const peca = await wardrobeSapi.alterarPeca(idUtilizador, idPeca, alteracoes);
      if (!peca) throw naoEncontrado(); // apagada entre a leitura e a alteração
      await eventos.publicarSemFalhar(EVENTO_PECA, { idUtilizador, data: dadosEventoPeca('alterada', peca) });
      return paraPeca(peca);
    },

    /**
     * WDB-06: eliminação lógica (eliminadaData = agora) e wardrobe.piece.changed (eliminada). A peça sai
     * do catálogo e das sugestões, mas continua no histórico e nos conjuntos. Voltar a eliminar dá 404.
     */
    async eliminar(idUtilizador, idPeca) {
      await pecaAtiva(idUtilizador, idPeca);
      const peca = await wardrobeSapi.alterarPeca(idUtilizador, idPeca, { eliminadaData: new Date().toISOString() });
      if (!peca) throw naoEncontrado();
      await eventos.publicarSemFalhar(EVENTO_PECA, { idUtilizador, data: dadosEventoPeca('eliminada', peca) });
    },

    /** WDB-05: marca ou desmarca como favorita e publica wardrobe.favourite.changed. Devolve { favorita }. */
    async marcarFavorita(idUtilizador, idPeca, favorita) {
      await pecaAtiva(idUtilizador, idPeca);
      const peca = await wardrobeSapi.alterarPeca(idUtilizador, idPeca, { favorita });
      if (!peca) throw naoEncontrado();
      await eventos.publicarSemFalhar(EVENTO_FAVORITO, {
        idUtilizador,
        data: { tipo: 'peca', id: peca.idPeca, favorito: peca.favorita },
      });
      return { favorita: peca.favorita };
    },
  };
}

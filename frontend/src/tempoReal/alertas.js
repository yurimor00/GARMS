// Lista de alertas meteorológicos que a app mostra na faixa (SUG-06, SCRUM-103). Lógica pura, sem React.
//
// Cada weather:alert traz { alertId, fase, titulo, descricao, inicio, fim }. O alertId é igual em todas as fases
// do mesmo alerta (decisão «alertId estável e chave de repetidos separada»), por isso:
//   - PRIOR, START e PUBLISH mostram o alerta ou atualizam o que já está (fica no mesmo lugar);
//   - END tira-o;
//   - vários alertas ficam empilhados pela ordem de chegada.
// O «×» esconde o alerta só em memória (volta ao recarregar a página) e só enquanto a fase for a mesma: uma fase
// nova do mesmo alerta (ex.: PRIOR → START) é informação nova e volta a mostrá-lo.

export const FASES = ['PRIOR', 'START', 'END', 'PUBLISH'];

export const ESTADO_INICIAL = Object.freeze({ alertas: [], escondidos: {} });

/** Só aceita mensagens com alertId e uma fase conhecida; o resto é ignorado. */
export function alertaValido(mensagem) {
  return typeof mensagem?.alertId === 'string' && mensagem.alertId !== '' && FASES.includes(mensagem.fase);
}

function semChave(objeto, chave) {
  const { [chave]: _removida, ...resto } = objeto;
  return resto;
}

/**
 * @param {{ alertas: object[], escondidos: Record<string, string> }} estado
 * @param {{ tipo: 'recebido', alerta: object } | { tipo: 'esconder', alertId: string }} acao
 */
export function reduzirAlertas(estado, acao) {
  if (acao.tipo === 'recebido') {
    const { alerta } = acao;
    if (!alertaValido(alerta)) return estado;
    const { alertId, fase } = alerta;

    if (fase === 'END') {
      return {
        alertas: estado.alertas.filter((a) => a.alertId !== alertId),
        escondidos: semChave(estado.escondidos, alertId),
      };
    }

    const novo = {
      alertId,
      fase,
      titulo: alerta.titulo ?? '',
      descricao: alerta.descricao ?? null,
      inicio: alerta.inicio ?? null,
      fim: alerta.fim ?? null,
    };
    const existe = estado.alertas.some((a) => a.alertId === alertId);
    const alertas = existe
      ? estado.alertas.map((a) => (a.alertId === alertId ? novo : a))
      : [...estado.alertas, novo];
    const escondidoNoutraFase = alertId in estado.escondidos && estado.escondidos[alertId] !== fase;
    return { alertas, escondidos: escondidoNoutraFase ? semChave(estado.escondidos, alertId) : estado.escondidos };
  }

  if (acao.tipo === 'esconder') {
    const alerta = estado.alertas.find((a) => a.alertId === acao.alertId);
    if (!alerta) return estado;
    return { ...estado, escondidos: { ...estado.escondidos, [alerta.alertId]: alerta.fase } };
  }

  return estado;
}

/** Os alertas que a faixa mostra (sem os escondidos com o «×» nesta fase). */
export function alertasVisiveis(estado) {
  return estado.alertas.filter((a) => estado.escondidos[a.alertId] !== a.fase);
}

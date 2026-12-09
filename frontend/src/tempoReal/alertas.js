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

function dataValida(texto) {
  if (typeof texto !== 'string' || texto === '') return null;
  const data = new Date(texto);
  return Number.isNaN(data.getTime()) ? null : data;
}

/**
 * Quando é o alerta, em texto para a faixa: «Previsto a partir das 15:00» ou «Em curso até às 18:00».
 * PRIOR é um aviso antes do início; START é o início; PUBLISH é uma atualização, por isso decide-se pelas horas
 * (antes do início conta como previsto, depois como em curso). Noutro dia junta-se a data («a partir de 10/12 às 15:00»).
 * Sem a hora necessária, fica só «Previsto» ou «Em curso».
 * @param {{ fase: string, inicio: string | null, fim: string | null }} alerta
 * @param {Date} [agora]
 * @param {string} [fusoHorario] só para os testes; por omissão, o do browser
 */
export function descreverQuando(alerta, agora = new Date(), fusoHorario = undefined) {
  const inicio = dataValida(alerta.inicio);
  const fim = dataValida(alerta.fim);
  const previsto = alerta.fase === 'PRIOR' || (alerta.fase === 'PUBLISH' && inicio !== null && inicio > agora);

  const dia = (d) =>
    new Intl.DateTimeFormat('pt-PT', { day: '2-digit', month: '2-digit', timeZone: fusoHorario }).format(d);
  const hora = (d) =>
    new Intl.DateTimeFormat('pt-PT', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: fusoHorario }).format(d);
  const mesmoDia = (d) => dia(d) === dia(agora);

  if (previsto) {
    if (!inicio) return 'Previsto';
    return mesmoDia(inicio) ? `Previsto a partir das ${hora(inicio)}` : `Previsto a partir de ${dia(inicio)} às ${hora(inicio)}`;
  }
  if (!fim) return 'Em curso';
  return mesmoDia(fim) ? `Em curso até às ${hora(fim)}` : `Em curso até ${dia(fim)} às ${hora(fim)}`;
}

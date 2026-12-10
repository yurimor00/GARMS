// Ao recarregar, a app volta ao sítio da página onde a pessoa estava.
// O browser tenta repor o scroll sozinho, mas falha aqui: quando a página recarrega, o conteúdo ainda não existe
// (primeiro recupera-se a sessão do Auth0, depois chegam os dados da API), por isso a página é curta demais.
//
// - Antes de sair (pagehide: recarregar, fechar, ir ao Auth0), guarda-se o caminho e o scroll no sessionStorage
//   (só deste separador; um separador novo começa no topo).
// - Ao carregar, se o caminho for o mesmo, espera-se que a página cresça o suficiente (ResizeObserver) e repõe-se.
// - Desiste se a pessoa começar a mexer (roda, toque, tecla) ou ao fim de alguns segundos, para não a puxar.
// Não se mexe em history.scrollRestoration: o voltar/avançar dentro da app continua como o browser o faz.

export const CHAVE = 'garms:posicao';
export const LIMITE_MS = 8000;
const EVENTOS_DESISTIR = ['wheel', 'touchstart', 'keydown', 'mousedown'];

/** Guarda a posição atual. Nunca lança (sessionStorage pode estar bloqueado). */
export function guardarPosicao(armazenamento, caminho, y) {
  try {
    armazenamento.setItem(CHAVE, JSON.stringify({ caminho, y: Math.round(y) }));
  } catch {
    // Sem sessionStorage, recarregar volta ao topo; o resto funciona
  }
}

/** Lê e apaga a posição guardada. null se não houver ou for inválida. */
export function lerPosicao(armazenamento) {
  try {
    const texto = armazenamento.getItem(CHAVE);
    armazenamento.removeItem(CHAVE);
    if (!texto) return null;
    const { caminho, y } = JSON.parse(texto);
    if (typeof caminho !== 'string' || !Number.isFinite(y) || y <= 0) return null;
    return { caminho, y };
  } catch {
    return null;
  }
}

/**
 * Repõe o scroll em y assim que a página tiver altura para isso.
 * @param {number} y
 * @param {{ janela?: Window, limiteMs?: number, aoTerminar?: () => void }} [opcoes]
 *   aoTerminar: chamado quando repôs, a pessoa mexeu ou acabou o prazo (não quando se cancela)
 * @returns {() => void} cancelar
 */
export function reporQuandoCouber(y, { janela = window, limiteMs = LIMITE_MS, aoTerminar } = {}) {
  const raiz = janela.document.documentElement;
  const maximo = () => raiz.scrollHeight - janela.innerHeight;
  let ativo = true;
  let observador = null;

  function parar() {
    ativo = false;
    observador?.disconnect();
    janela.clearTimeout(prazo);
    for (const evento of EVENTOS_DESISTIR) janela.removeEventListener(evento, terminar);
  }
  function terminar() {
    if (!ativo) return;
    parar();
    aoTerminar?.();
  }
  function tentar() {
    if (ativo && maximo() >= y) {
      janela.scrollTo(0, y);
      terminar();
    }
  }

  const prazo = janela.setTimeout(() => {
    // A página não chegou a crescer tanto (ex.: menos peças): fica o mais perto possível
    if (ativo && maximo() > 0) janela.scrollTo(0, Math.min(y, maximo()));
    terminar();
  }, limiteMs);
  for (const evento of EVENTOS_DESISTIR) janela.addEventListener(evento, terminar, { passive: true });
  if (typeof janela.ResizeObserver === 'function') {
    observador = new janela.ResizeObserver(tentar);
    observador.observe(janela.document.body);
  }
  tentar();

  return () => {
    if (ativo) parar();
  };
}

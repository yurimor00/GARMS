// Liga a posição de scroll (posicaoScroll.js) à app: usado uma vez, no Layout, que só existe com sessão.
// A posição guardada lê-se uma só vez por carregamento da página (variável do módulo), para que o StrictMode
// do React, que monta, desmonta e volta a montar, não a perca; só se esquece quando a reposição termina.
import { useEffect } from 'react';
import { guardarPosicao, lerPosicao, reporQuandoCouber } from './posicaoScroll.js';

let lida = false;
let pendente = null;

function armazenamento() {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

const caminhoAtual = () => window.location.pathname + window.location.search;

export function useReporPosicao() {
  useEffect(() => {
    const sessao = armazenamento();
    const guardar = () => sessao && guardarPosicao(sessao, caminhoAtual(), window.scrollY);
    window.addEventListener('pagehide', guardar);

    if (!lida) {
      lida = true;
      pendente = sessao ? lerPosicao(sessao) : null;
    }
    let cancelar = () => {};
    if (pendente && pendente.caminho === caminhoAtual()) {
      cancelar = reporQuandoCouber(pendente.y, { aoTerminar: () => { pendente = null; } });
    } else {
      pendente = null;
    }

    return () => {
      window.removeEventListener('pagehide', guardar);
      cancelar();
    };
  }, []);
}

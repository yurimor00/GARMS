// Hook para carregar dados numa página, com os três estados que todas as páginas têm de mostrar:
// a carregar, erro e dados.
//
//   const api = useApi();
//   const { dados, erro, aCarregar, recarregar } = usePedido(() => api.pecas.listar({ page }), [page]);
//
//   if (aCarregar) return <ACarregar />;
//   if (erro) return <EstadoErro erro={erro} aoTentarDeNovo={recarregar} />;
//   if (!dados.items.length) return <EstadoVazio … />;
//
// As dependências são comparadas pelo valor (JSON), por isso podem ser objetos simples (ex.: filtros).
import { useCallback, useEffect, useState } from 'react';

/**
 * @template T
 * @param {() => Promise<T>} carregar função que faz o pedido
 * @param {unknown[]} dependencias quando mudam, o pedido é repetido (ex.: [page, filtros])
 * @returns {{ dados: T | null, erro: Error | null, aCarregar: boolean, recarregar: () => void }}
 */
export function usePedido(carregar, dependencias = []) {
  const [versao, setVersao] = useState(0);
  const chave = JSON.stringify([dependencias, versao]);
  // Guarda a resposta junto da chave do pedido que a pediu: «a carregar» = ainda não há resposta para a chave atual
  const [resposta, setResposta] = useState({ chave: null, dados: null, erro: null });

  useEffect(() => {
    let ativo = true; // ignora respostas que chegam depois de a página mudar
    carregar().then(
      (dados) => ativo && setResposta({ chave, dados, erro: null }),
      (erro) => ativo && setResposta({ chave, dados: null, erro }),
    );
    return () => {
      ativo = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chave]);

  const recarregar = useCallback(() => setVersao((v) => v + 1), []);
  const aCarregar = resposta.chave !== chave;
  return {
    dados: resposta.dados, // enquanto carrega, mantém os dados anteriores (útil para «Carregar mais»)
    erro: aCarregar ? null : resposta.erro,
    aCarregar,
    recarregar,
  };
}

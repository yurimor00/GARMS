// Guarda-roupa (rota /wardrobe), F1 (SCRUM-111): grelha das peças do utilizador (WDB-01 GET /pieces).
// Ecrãs do Figma: Wardrobe, Wardrobe – Load more e Wardrobe – Empty (mobile e desktop).
// A pesquisa e os filtros são a F7 (SCRUM-117).
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useApi } from '../../api/ContextoApi.jsx';
import { usePedido } from '../../api/usePedido.js';
import { ACarregar, Botao, CabecalhoPagina, EstadoErro, EstadoVazio } from '../../componentes';
import { CartaoPeca } from './CartaoPeca.jsx';
import estilos from './GuardaRoupa.module.css';

/** Peças por página: divide certo por 2, 3 e 4 colunas (o contrato aceita de 1 a 100). */
export const TAMANHO_PAGINA = 12;

const textoPecas = (n) => `${n} ${n === 1 ? 'peça' : 'peças'}`;

export function GuardaRoupa() {
  const api = useApi();
  const [pagina, setPagina] = useState(1);
  // Peças das páginas anteriores à que está a ser pedida (o «Carregar mais» junta-as à lista)
  const [anteriores, setAnteriores] = useState({ pecas: [], total: 0 });
  const { dados, erro, aCarregar, recarregar } = usePedido(
    () => api.pecas.listar({ page: pagina, size: TAMANHO_PAGINA }),
    [pagina],
  );

  // Primeira página: ecrã inteiro a carregar ou de erro
  if (pagina === 1 && aCarregar) return <ACarregar />;
  if (pagina === 1 && erro) return <EstadoErro erro={erro} aoTentarDeNovo={recarregar} />;

  // Enquanto a página seguinte carrega (ou se falhou), mostram-se só as que já estavam
  const paginaAtual = aCarregar || erro ? null : dados;
  const pecas = paginaAtual ? [...anteriores.pecas, ...paginaAtual.items] : anteriores.pecas;
  const total = paginaAtual ? paginaAtual.total : anteriores.total;

  function carregarMais() {
    setAnteriores({ pecas, total });
    setPagina((p) => p + 1);
  }

  const cabecalho = (
    <CabecalhoPagina
      titulo="Guarda-roupa"
      subtitulo={textoPecas(total)}
      acao={
        <span className={estilos.soDesktop}>
          <Botao para="/pieces/new">Adicionar peça</Botao>
        </span>
      }
    />
  );

  if (total === 0) {
    return (
      <>
        {cabecalho}
        <EstadoVazio
          titulo="Ainda não tens peças"
          texto="Adiciona a primeira: tira uma fotografia, dá-lhe um nome e escolhe o tempo para que serve."
          acao={<Botao para="/pieces/new">Adicionar a primeira peça</Botao>}
        />
      </>
    );
  }

  return (
    <>
      {cabecalho}
      <ul className={estilos.grelha}>
        {pecas.map((peca) => (
          <li key={peca.idPeca}>
            <CartaoPeca peca={peca} />
          </li>
        ))}
      </ul>

      {pecas.length < total && (
        <div className={estilos.rodape}>
          <p className={estilos.contagem} aria-live="polite">
            A mostrar {pecas.length} de {textoPecas(total)}
          </p>
          {erro ? (
            <div className={estilos.erroMais} role="alert">
              <p>{erro.message}</p>
              <Botao variante="secundario" className={estilos.botaoMais} onClick={recarregar}>
                Tentar de novo
              </Botao>
            </div>
          ) : (
            <Botao variante="secundario" className={estilos.botaoMais} onClick={carregarMais} disabled={aCarregar}>
              {aCarregar ? 'A carregar…' : 'Carregar mais'}
            </Botao>
          )}
        </div>
      )}

      <Link to="/pieces/new" className={estilos.adicionar} aria-label="Adicionar peça">
        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
      </Link>
    </>
  );
}

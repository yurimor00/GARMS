// Guarda-roupa (rota /wardrobe), F1 (SCRUM-111): grelha das peças do utilizador (WDB-01 GET /pieces).
// Ecrãs do Figma: Wardrobe, Wardrobe – Load more e Wardrobe – Empty (mobile e desktop).
// F7 (SCRUM-117): pesquisa e filtros (FiltrosCatalogo), guardados no URL para o «Voltar» funcionar.
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useApi } from '../../api/ContextoApi.jsx';
import { usePedido } from '../../api/usePedido.js';
import { ACarregar, Botao, CabecalhoPagina, EstadoErro, EstadoVazio } from '../../componentes';
import { CartaoPeca } from './CartaoPeca.jsx';
import { FiltrosCatalogo } from './FiltrosCatalogo.jsx';
import { contarFiltros, filtrosDoUrl, urlDosFiltros } from './filtrosUrl.js';
import estilos from './GuardaRoupa.module.css';

/** Peças por página: divide certo por 2, 3 e 4 colunas (o contrato aceita de 1 a 100). */
export const TAMANHO_PAGINA = 12;

const textoPecas = (n) => `${n} ${n === 1 ? 'peça' : 'peças'}`;
const semPaginas = { pecas: [], total: 0 };

export function GuardaRoupa() {
  const api = useApi();
  const [parametros, setParametros] = useSearchParams();
  const filtros = filtrosDoUrl(parametros);
  const chave = JSON.stringify(filtros);
  const comFiltros = contarFiltros(filtros) > 0;

  // Página pedida e peças das páginas anteriores (o «Carregar mais» junta-as à lista).
  // Quando os filtros mudam (chave diferente), recomeça na página 1.
  const [paginacao, setPaginacao] = useState({ chave, pagina: 1, anteriores: semPaginas });
  const { pagina, anteriores } = paginacao.chave === chave ? paginacao : { pagina: 1, anteriores: semPaginas };

  const { dados, erro, aCarregar, recarregar } = usePedido(
    () => api.pecas.listar({ ...filtros, page: pagina, size: TAMANHO_PAGINA }),
    [chave, pagina],
  );

  // Cada mudança de filtro fica no histórico (o «Voltar» desfaz o último filtro)
  const mudarFiltros = (novos) => setParametros(urlDosFiltros(novos));

  // Enquanto a página seguinte carrega (ou se falhou), mostram-se só as que já estavam
  const paginaAtual = aCarregar || erro ? null : dados;
  const pecas = paginaAtual ? [...anteriores.pecas, ...paginaAtual.items] : anteriores.pecas;
  const total = paginaAtual ? paginaAtual.total : anteriores.total;
  const primeira = pagina === 1;

  function carregarMais() {
    setPaginacao({ chave, pagina: pagina + 1, anteriores: { pecas, total } });
  }

  const cabecalho = (
    <CabecalhoPagina
      titulo="Guarda-roupa"
      subtitulo={primeira && (aCarregar || erro) ? undefined : textoPecas(total)}
      acao={
        <span className={estilos.soDesktop}>
          <Botao para="/pieces/new">Adicionar peça</Botao>
        </span>
      }
    />
  );
  // Os filtros só aparecem quando há peças ou filtros escolhidos (com o guarda-roupa vazio não há o que filtrar)
  const mostrarFiltros = comFiltros || !primeira || aCarregar || erro || total > 0;
  const filtrosUi = mostrarFiltros && <FiltrosCatalogo filtros={filtros} aoMudar={mudarFiltros} />;

  // Primeiro carregamento (ainda sem dados): só «A carregar…», como na F1
  if (primeira && aCarregar && !dados) return <ACarregar />;

  // Ao mudar os filtros: o carregamento e o erro ocupam a área da lista (o cabeçalho e os filtros ficam)
  if (primeira && aCarregar) {
    return (
      <>
        {cabecalho}
        {filtrosUi}
        <ACarregar />
      </>
    );
  }
  if (primeira && erro) {
    return (
      <>
        {cabecalho}
        {filtrosUi}
        <EstadoErro erro={erro} aoTentarDeNovo={recarregar} />
      </>
    );
  }

  if (total === 0) {
    return (
      <>
        {cabecalho}
        {filtrosUi}
        {comFiltros ? (
          <EstadoVazio
            icone="🔍"
            titulo="Nenhuma peça com estes filtros"
            texto="Experimenta outra pesquisa ou limpa os filtros."
            acao={
              <Botao variante="secundario" onClick={() => mudarFiltros({})}>
                Limpar filtros
              </Botao>
            }
          />
        ) : (
          <EstadoVazio
            titulo="Ainda não tens peças"
            texto="Adiciona a primeira: tira uma fotografia, dá-lhe um nome e escolhe o tempo para que serve."
            acao={<Botao para="/pieces/new">Adicionar a primeira peça</Botao>}
          />
        )}
      </>
    );
  }

  return (
    <>
      {cabecalho}
      {filtrosUi}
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
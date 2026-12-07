// Pesquisa e filtros do guarda-roupa (F7, SCRUM-117). Ecrã do Figma: Wardrobe – Filters.
// Os filtros são os parâmetros do WDB-01 GET /pieces (q, idCategoria, estacao, corNome, favorita); as opções vêm do
// catálogo (WDB-02 GET /catalog). No mobile ficam num painel que abre e fecha; no desktop estão sempre à vista.
import { useId, useState } from 'react';
import { useApi } from '../../api/ContextoApi.jsx';
import { usePedido } from '../../api/usePedido.js';
import { Botao } from '../../componentes';
import { CORES, NOMES_ESTACOES } from '../Peca/opcoesPeca.js';
import { contarFiltros } from './filtrosUrl.js';
import estilos from './GuardaRoupa.module.css';

/**
 * @param {{
 *   filtros: { q?: string, idCategoria?: number, estacao?: string, corNome?: string, favorita?: boolean },
 *   aoMudar: (filtros: object) => void,
 * }} props
 */
export function FiltrosCatalogo({ filtros, aoMudar }) {
  const api = useApi();
  const catalogo = usePedido(() => api.catalogo.obter(), []);
  const id = useId();
  const [aberto, setAberto] = useState(false);

  // O texto escrito só é pesquisado ao submeter; se o URL mudar (ex.: «Voltar»), o campo acompanha
  const [texto, setTexto] = useState(filtros.q ?? '');
  const [qVisto, setQVisto] = useState(filtros.q);
  if (filtros.q !== qVisto) {
    setQVisto(filtros.q);
    setTexto(filtros.q ?? '');
  }

  const mudar = (campo, valor) => aoMudar({ ...filtros, [campo]: valor === '' ? undefined : valor });

  function pesquisar(evento) {
    evento.preventDefault();
    mudar('q', texto.trim());
  }

  const quantos = contarFiltros(filtros);
  const categorias = catalogo.dados?.categorias ?? [];
  const estacoes = catalogo.dados?.estacoes ?? Object.keys(NOMES_ESTACOES);

  return (
    <div className={estilos.filtros}>
      <form className={estilos.pesquisa} role="search" onSubmit={pesquisar}>
        <label htmlFor={`${id}-q`} className="so-leitor-ecra">
          Pesquisar peças
        </label>
        <input
          id={`${id}-q`}
          type="search"
          className={estilos.campoFiltro}
          placeholder="Pesquisar pelo nome"
          value={texto}
          onChange={(evento) => setTexto(evento.target.value)}
        />
        <Botao type="submit" variante="secundario">
          Pesquisar
        </Botao>
      </form>

      {/* Só no mobile: o painel abre e fecha */}
      <button
        type="button"
        className={estilos.botaoFiltros}
        aria-expanded={aberto}
        aria-controls={`${id}-painel`}
        onClick={() => setAberto((a) => !a)}
      >
        {quantos ? `Filtros (${quantos})` : 'Filtros'}
      </button>

      <div id={`${id}-painel`} className={`${estilos.painel} ${aberto ? estilos.painelAberto : ''}`}>
        <div className={estilos.filtro}>
          <label htmlFor={`${id}-categoria`}>Categoria</label>
          <select
            id={`${id}-categoria`}
            className={estilos.campoFiltro}
            value={filtros.idCategoria ?? ''}
            onChange={(evento) => mudar('idCategoria', evento.target.value && Number(evento.target.value))}
            disabled={catalogo.aCarregar}
          >
            <option value="">Todas</option>
            {categorias.map((c) => (
              <option key={c.idCategoria} value={c.idCategoria}>
                {c.nome}
              </option>
            ))}
          </select>
        </div>

        <div className={estilos.filtro}>
          <label htmlFor={`${id}-estacao`}>Estação</label>
          <select
            id={`${id}-estacao`}
            className={estilos.campoFiltro}
            value={filtros.estacao ?? ''}
            onChange={(evento) => mudar('estacao', evento.target.value)}
          >
            <option value="">Todas</option>
            {estacoes.map((e) => (
              <option key={e} value={e}>
                {NOMES_ESTACOES[e] ?? e}
              </option>
            ))}
          </select>
        </div>

        <div className={estilos.filtro}>
          <label htmlFor={`${id}-cor`}>Cor</label>
          <select
            id={`${id}-cor`}
            className={estilos.campoFiltro}
            value={filtros.corNome ?? ''}
            onChange={(evento) => mudar('corNome', evento.target.value)}
          >
            <option value="">Todas</option>
            {CORES.map((c) => (
              <option key={c.nome} value={c.nome}>
                {c.rotulo}
              </option>
            ))}
          </select>
        </div>

        <label className={estilos.soFavoritas}>
          <input
            type="checkbox"
            checked={Boolean(filtros.favorita)}
            onChange={(evento) => mudar('favorita', evento.target.checked || undefined)}
          />
          Só favoritas
        </label>

        {catalogo.erro && (
          // Sem role="alert": a lista continua a funcionar, só faltam as categorias
          <p className={estilos.avisoFiltros}>
            Não foi possível carregar as categorias.{' '}
            <button type="button" className={estilos.ligacao} onClick={catalogo.recarregar}>
              Tentar de novo
            </button>
          </p>
        )}

        {quantos > 0 && (
          <Botao variante="secundario" onClick={() => aoMudar({})}>
            Limpar filtros
          </Botao>
        )}
      </div>
    </div>
  );
}
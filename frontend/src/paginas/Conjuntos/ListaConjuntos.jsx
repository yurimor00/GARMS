// Lista de conjuntos (rota /outfits), SCRUM-75: consulta via api.conjuntos.listar
// e navegação para criar (/outfits/new) ou ver detalhe (/outfits/:idConjunto).
import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useApi } from '../../api/ContextoApi.jsx';
import { usePedido } from '../../api/usePedido.js';
import {
  ACarregar,
  Botao,
  CabecalhoPagina,
  EstadoErro,
  EstadoVazio,
} from '../../componentes';
import { BotaoFavorito } from './BotaoFavorito.jsx';
import estilos from './ListaConjuntos.module.css';

const TAMANHO_PAGINA = 24;

function BotaoNovoConjunto() {
  return (
    <Link to="/outfits/new" className={estilos.linkNovo}>
      <Botao type="button">Novo Conjunto</Botao>
    </Link>
  );
}

export function ListaConjuntos() {
  const api = useApi();
  const navegar = useNavigate();
  const [apenasFavoritos, setApenasFavoritos] = useState(false);

  const filtros = useMemo(
    () => ({
      page: 1,
      size: TAMANHO_PAGINA,
      ...(apenasFavoritos ? { conjuntoFavorito: true } : {}),
    }),
    [apenasFavoritos],
  );

  const { dados, erro, aCarregar, recarregar } = usePedido(
    () => api.conjuntos.listar(filtros),
    [filtros],
  );

  const conjuntos = dados?.items ?? [];

  async function alternarFavoritoConjunto(conjunto, proximoFavorito) {
    await api.conjuntos.marcarFavorito(conjunto.idConjunto, proximoFavorito);
    if (apenasFavoritos && !proximoFavorito) {
      recarregar();
    }
  }

  return (
    <div className={estilos.pagina}>
      <CabecalhoPagina
        titulo="Conjuntos"
        acao={<BotaoNovoConjunto />}
      />

      {aCarregar && !dados && <ACarregar />}
      {erro && !dados && <EstadoErro erro={erro} aoTentarDeNovo={recarregar} />}

      {!erro && (
        <>
          <div className={estilos.barraFiltros}>
            <button
              type="button"
              aria-pressed={!apenasFavoritos}
              onClick={() => setApenasFavoritos(false)}
              className={`${estilos.chip} ${!apenasFavoritos ? estilos.chipAtivo : ''}`}
            >
              Todas
            </button>
            <button
              type="button"
              aria-pressed={apenasFavoritos}
              onClick={() => setApenasFavoritos(true)}
              className={`${estilos.chip} ${apenasFavoritos ? estilos.chipAtivo : ''}`}
            >
              Favoritos
            </button>
          </div>

          {conjuntos.length === 0 ? (
            <EstadoVazio
              titulo={apenasFavoritos ? 'Sem conjuntos favoritos' : 'Ainda não tens conjuntos'}
              texto={
                apenasFavoritos
                  ? 'Marca conjuntos como favoritos para os encontrares rapidamente aqui.'
                  : 'Cria o teu primeiro conjunto combinando pelo menos 2 peças do teu guarda-roupa.'
              }
              acao={!apenasFavoritos && <BotaoNovoConjunto />}
            />
          ) : (
            <ul className={estilos.grelha}>
              {conjuntos.map((conjunto) => {
                const pecas = conjunto.pecas ?? [];
                const totalPecas = pecas.length;

                return (
                  <li key={conjunto.idConjunto} className={estilos.cartao}>
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => navegar(`/outfits/${conjunto.idConjunto}`)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          navegar(`/outfits/${conjunto.idConjunto}`);
                        }
                      }}
                      className={estilos.areaCliquavel}
                    >
                      <div className={estilos.colagem}>
                        {pecas.slice(0, 4).map((peca, indice) => (
                          <div
                            key={`${peca.idPeca}-${indice}`}
                            className={`${estilos.celulaPeca} ${
                              peca.eliminada ? estilos.pecaEliminada : ''
                            }`}
                          >
                            {peca.miniaturaUrl ? (
                              <img
                                src={peca.miniaturaUrl}
                                alt=""
                                className={estilos.miniatura}
                              />
                            ) : (
                              <span className={estilos.marcadorPeca}>
                                {peca.eliminada ? '×' : `#${peca.idPeca}`}
                              </span>
                            )}
                          </div>
                        ))}
                        {pecas.length === 0 && (
                          <span className={estilos.marcadorPeca}>Sem peças</span>
                        )}
                      </div>
                    </div>

                    <div className={estilos.meta}>
                      <div className={estilos.cabecalhoCartao}>
                        <Link
                          to={`/outfits/${conjunto.idConjunto}`}
                          className={estilos.ligacaoNome}
                        >
                          <h2 className={estilos.nome}>{conjunto.nome}</h2>
                        </Link>
                        <BotaoFavorito
                          favorita={conjunto.conjuntoFavorito}
                          aoAlternar={(proximo) =>
                            alternarFavoritoConjunto(conjunto, proximo)
                          }
                        />
                      </div>
                      <p className={estilos.detalhe}>
                        {totalPecas} {totalPecas === 1 ? 'peça' : 'peças'}
                        {conjunto.codigoEstilo ? ` · ${conjunto.codigoEstilo}` : ''}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
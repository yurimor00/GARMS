// Detalhe de um conjunto (rota /outfits/:idConjunto), F4 (SCRUM-114): OTF-02 (ver), OTF-06 (favorito),
// ligação para editar (OTF-04) e eliminar com confirmação (OTF-05).
import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useApi } from '../../api/ContextoApi.jsx';
import { usePedido } from '../../api/usePedido.js';
import { ACarregar, Botao, EstadoErro } from '../../componentes';
import { BotaoFavorito } from './BotaoFavorito.jsx';
import estilos from './DetalheConjunto.module.css';
import { rotuloEstilo } from './rotulosEstilo.js';

// O conjunto (PecaNoConjunto) só traz idPeca, miniatura e se foi eliminada: os nomes vêm da lista de peças.
const TAMANHO_PAGINA_PECAS = 100;
const LIMITE_NOME = 22;

function encurtarNome(nome, limite = LIMITE_NOME) {
  const limpo = (nome ?? '').trim();
  return limpo.length > limite ? `${limpo.slice(0, limite - 1).trimEnd()}…` : limpo;
}

export function DetalheConjunto() {
  const api = useApi();
  const navegar = useNavigate();
  const { idConjunto } = useParams();

  const [aConfirmarEliminacao, setAConfirmarEliminacao] = useState(false);
  const [aEliminar, setAEliminar] = useState(false);
  const [erroEliminacao, setErroEliminacao] = useState(null);

  const { dados: conjunto, erro, aCarregar, recarregar } = usePedido(
    () => api.conjuntos.obter(idConjunto),
    [idConjunto],
  );

  // Os nomes são um extra: se este pedido falhar, a página mostra na mesma as peças.
  const { dados: dadosPecas } = usePedido(
    () => api.pecas.listar({ page: 1, size: TAMANHO_PAGINA_PECAS }),
    [],
  );
  const nomesPorId = useMemo(
    () => new Map((dadosPecas?.items ?? []).map((p) => [p.idPeca, p.nome])),
    [dadosPecas],
  );

  function pedirConfirmacao() {
    if (aEliminar) return;
    setErroEliminacao(null);
    setAConfirmarEliminacao(true);
  }

  function cancelarEliminacao() {
    if (aEliminar) return;
    setAConfirmarEliminacao(false);
    setErroEliminacao(null);
  }

  async function confirmarEliminacao() {
    if (!conjunto || aEliminar) return;
    setErroEliminacao(null);
    setAEliminar(true);

    try {
      await api.conjuntos.eliminar(conjunto.idConjunto);
      navegar('/outfits', { replace: true });
    } catch (err) {
      setErroEliminacao(err?.message || 'Não foi possível eliminar o conjunto.');
      setAEliminar(false);
    }
  }

  if (aCarregar && !conjunto) return <ACarregar />;
  if (erro && !conjunto) {
    return <EstadoErro erro={erro} aoTentarDeNovo={recarregar} />;
  }
  if (!conjunto) return null;

  const pecas = conjunto.pecas ?? [];
  const usos = typeof conjunto.usos === 'number' ? conjunto.usos : null;

  return (
    <div className={estilos.pagina}>
      <header className={estilos.topo}>
        <div className={estilos.topoEsquerda}>
          <button
            type="button"
            className={estilos.botaoVoltar}
            onClick={() => navegar('/outfits')}
            aria-label="Voltar aos conjuntos"
          >
            ‹
          </button>
          <div>
            <h1 className={estilos.titulo}>{conjunto.nome}</h1>
            <p className={estilos.submeta}>
              {pecas.length} {pecas.length === 1 ? 'peça' : 'peças'}
              {conjunto.codigoEstilo ? ` · ${rotuloEstilo(conjunto.codigoEstilo)}` : ''}
              {usos !== null ? ` · ${usos} ${usos === 1 ? 'uso' : 'usos'}` : ''}
            </p>
          </div>
        </div>

        <div className={estilos.topoDireita}>
          <BotaoFavorito
            favorita={conjunto.conjuntoFavorito}
            aoAlternar={(proximoFavorito) =>
              api.conjuntos.marcarFavorito(conjunto.idConjunto, proximoFavorito)
            }
          />
          <Botao variante="secundario" para={`/outfits/${conjunto.idConjunto}/edit`}>
            Editar
          </Botao>
          {!aConfirmarEliminacao && (
            <Botao variante="perigo" disabled={aEliminar} onClick={pedirConfirmacao}>
              Eliminar
            </Botao>
          )}
          <Botao para="/outfits/new" className={estilos.soDesktop}>
            Novo conjunto
          </Botao>
        </div>
      </header>

      {aConfirmarEliminacao && (
        <div role="region" aria-label="Confirmar eliminação" className={estilos.confirmacaoEliminacao}>
          <p className={estilos.textoConfirmacao}>
            Tens a certeza de que queres eliminar «{conjunto.nome}»?
          </p>
          <div className={estilos.acoesConfirmacao}>
            <Botao variante="secundario" disabled={aEliminar} onClick={cancelarEliminacao}>
              Cancelar
            </Botao>
            <Botao variante="perigo" disabled={aEliminar} onClick={confirmarEliminacao}>
              {aEliminar ? 'A eliminar…' : 'Confirmar eliminação'}
            </Botao>
          </div>
        </div>
      )}

      {erroEliminacao && (
        <p role="alert" className={estilos.erroEliminacao}>
          {erroEliminacao}
        </p>
      )}

      <section aria-label="Peças do conjunto" className={estilos.secaoPecas}>
        <h2 className={estilos.subtitulo}>Peças incluídas</h2>

        <ul className={estilos.grelhaPecas}>
          {pecas.map((peca, indice) => {
            const nomeCompleto = nomesPorId.get(peca.idPeca) ?? (peca.eliminada ? 'Peça removida' : 'Peça');
            return (
              <li
                key={`${peca.idPeca}-${indice}`}
                className={`${estilos.cartaoPeca} ${peca.eliminada ? estilos.eliminada : ''}`}
              >
                <div className={estilos.moldura}>
                  {peca.miniaturaUrl ? (
                    <img src={peca.miniaturaUrl} alt={nomeCompleto} className={estilos.imagem} />
                  ) : (
                    <span className={estilos.semImagem} aria-hidden="true">
                      {nomeCompleto[0]?.toUpperCase()}
                    </span>
                  )}
                </div>

                <div className={estilos.infoPeca}>
                  <span className={estilos.nomePeca} title={nomeCompleto}>
                    {encurtarNome(nomeCompleto)}
                  </span>
                  {peca.eliminada ? (
                    <span className={estilos.avisoEliminada}>Removida do guarda-roupa</span>
                  ) : (
                    <Link to={`/pieces/${peca.idPeca}`} className={estilos.ligacaoPeca}>
                      Ver peça
                    </Link>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
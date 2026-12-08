// Consulta de um conjunto (rota /outfits/:idConjunto), SCRUM-75: obtém os dados
// via api.conjuntos.obter(idConjunto) e apresenta o conjunto e as respetivas peças.
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useApi } from '../../api/ContextoApi.jsx';
import { usePedido } from '../../api/usePedido.js';
import { ACarregar, Botao, EstadoErro } from '../../componentes';
import { BotaoFavorito } from './BotaoFavorito.jsx';
import estilos from './DetalheConjunto.module.css';

export function DetalheConjunto() {
  const api = useApi();
  const navegar = useNavigate();
  const { idConjunto } = useParams();

  const { dados: conjunto, erro, aCarregar, recarregar } = usePedido(
    () => api.conjuntos.obter(idConjunto),
    [idConjunto],
  );

  if (aCarregar && !conjunto) return <ACarregar />;
  if (erro && !conjunto) {
    return <EstadoErro erro={erro} aoTentarDeNovo={recarregar} />;
  }
  if (!conjunto) return null;

  const pecas = conjunto.pecas ?? [];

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
              {conjunto.codigoEstilo ? ` · ${conjunto.codigoEstilo}` : ''}
              {typeof conjunto.usos === 'number' ? ` · ${conjunto.usos} usos` : ''}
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
          <Link to="/outfits/new" className={estilos.linkNovo}>
            <Botao type="button">Novo Conjunto</Botao>
          </Link>
        </div>
      </header>

      <section aria-label="Peças do conjunto" className={estilos.secaoPecas}>
        <h2 className={estilos.subtitulo}>Peças incluídas</h2>

        <ul className={estilos.grelhaPecas}>
          {pecas.map((peca, indice) => (
            <li
              key={`${peca.idPeca}-${indice}`}
              className={`${estilos.cartaoPeca} ${peca.eliminada ? estilos.eliminada : ''}`}
            >
              <div className={estilos.moldura}>
                {peca.miniaturaUrl ? (
                  <img
                    src={peca.miniaturaUrl}
                    alt={`Peça #${peca.idPeca}`}
                    className={estilos.imagem}
                  />
                ) : (
                  <span className={estilos.semImagem}>Peça #{peca.idPeca}</span>
                )}
              </div>

              <div className={estilos.infoPeca}>
                <span className={estilos.idPeca}>Peça #{peca.idPeca}</span>
                {peca.eliminada ? (
                  <span className={estilos.avisoEliminada}>Removida do guarda-roupa</span>
                ) : (
                  <Link to={`/pieces/${peca.idPeca}`} className={estilos.ligacaoPeca}>
                    Ver peça
                  </Link>
                )}
              </div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
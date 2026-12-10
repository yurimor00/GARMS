// «Os teus conjuntos» do ecrã Hoje (F5, SCRUM-115). Ecrã do Figma: lista «Your saved outfits» de Today – Weather
// unavailable / Location denied.
// Sem Recommendation Service (fora da entrega), o ecrã não mostra sugestões: mostra sempre os conjuntos guardados
// (#74). O GET /today continua a devolver sugestao = null, para um serviço futuro encaixar sem mudar a API.
import { Link } from 'react-router-dom';
import { useApi } from '../../api/ContextoApi.jsx';
import { usePedido } from '../../api/usePedido.js';
import { Botao } from '../../componentes';
import iconeSeta from './icones/seta.svg';
import estilos from './Hoje.module.css';

const CONJUNTOS_MOSTRADOS = 2;

/** Miniatura de uma peça (a foto vem da API; sem foto, o quadrado fica vazio com o nome para o leitor de ecrã). */
function Miniatura({ peca }) {
  return (
    <span className={`${estilos.miniatura} ${estilos.miniaturaPequena}`}>
      {peca.miniaturaUrl ? <img src={peca.miniaturaUrl} alt={peca.nome} loading="lazy" /> : <span className="so-leitor-ecra">{peca.nome}</span>}
    </span>
  );
}

/** Os conjuntos guardados (como no Figma), com «Ver todos» para a lista completa. */
export function ConjuntosGuardados() {
  const api = useApi();
  const { dados, erro, aCarregar } = usePedido(() => api.conjuntos.listar({ page: 1, size: CONJUNTOS_MOSTRADOS }), []);
  const conjuntos = dados?.items ?? [];

  return (
    <section className={estilos.secao} aria-labelledby="conjuntos-titulo">
      <div className={estilos.secaoCabecalho}>
        <h2 id="conjuntos-titulo" className={estilos.secaoTitulo}>
          Os teus conjuntos
        </h2>
        <Link to="/outfits" className={estilos.ligacao}>
          Ver todos
        </Link>
      </div>

      {!aCarregar && !erro && conjuntos.length === 0 && (
        <div className={estilos.semConjuntos}>
          <p className={estilos.avisoTexto}>Ainda não tens conjuntos guardados.</p>
          <Botao variante="secundario" para="/outfits/new">
            Criar conjunto
          </Botao>
        </div>
      )}

      {conjuntos.length > 0 && (
        <ul className={estilos.listaConjuntos}>
          {conjuntos.map((conjunto) => (
            <li key={conjunto.idConjunto}>
              <Link to={`/outfits/${conjunto.idConjunto}`} className={estilos.linhaConjunto}>
                <span className={estilos.pecasConjunto}>
                  {(conjunto.pecas ?? []).slice(0, 3).map((peca) => (
                    <Miniatura key={peca.idPeca} peca={peca} />
                  ))}
                </span>
                <span className={estilos.nomeConjunto}>{conjunto.nome}</span>
                <img src={iconeSeta} alt="" width="18" height="18" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

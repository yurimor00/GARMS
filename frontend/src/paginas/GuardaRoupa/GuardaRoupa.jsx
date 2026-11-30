// Guarda-roupa (rota /wardrobe), F1 (SCRUM-111): grelha das peças do utilizador (WDB-01 GET /pieces).
// Ecrãs do Figma: Wardrobe (mobile) e Desktop – Wardrobe. A pesquisa e os filtros são a F7 (SCRUM-117).
import { Link } from 'react-router-dom';
import { useApi } from '../../api/ContextoApi.jsx';
import { usePedido } from '../../api/usePedido.js';
import { ACarregar, Botao, CabecalhoPagina, EstadoErro } from '../../componentes';
import { CartaoPeca } from './CartaoPeca.jsx';
import estilos from './GuardaRoupa.module.css';

/** Peças por página: divide certo por 2, 3 e 4 colunas (o contrato aceita de 1 a 100). */
export const TAMANHO_PAGINA = 12;

const textoPecas = (n) => `${n} ${n === 1 ? 'peça' : 'peças'}`;

export function GuardaRoupa() {
  const api = useApi();
  const { dados, erro, aCarregar, recarregar } = usePedido(
    () => api.pecas.listar({ page: 1, size: TAMANHO_PAGINA }),
    [],
  );

  if (aCarregar) return <ACarregar />;
  if (erro) return <EstadoErro erro={erro} aoTentarDeNovo={recarregar} />;

  return (
    <>
      <CabecalhoPagina
        titulo="Guarda-roupa"
        subtitulo={textoPecas(dados.total)}
        acao={
          <span className={estilos.soDesktop}>
            <Botao para="/pieces/new">Adicionar peça</Botao>
          </span>
        }
      />
      <ul className={estilos.grelha}>
        {dados.items.map((peca) => (
          <li key={peca.idPeca}>
            <CartaoPeca peca={peca} />
          </li>
        ))}
      </ul>
      <Link to="/pieces/new" className={estilos.adicionar} aria-label="Adicionar peça">
        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
      </Link>
    </>
  );
}

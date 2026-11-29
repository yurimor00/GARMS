// Ecrã provisório das páginas que ainda não foram feitas. Quem fizer a página apaga-o.
import { Cartao } from './Cartao.jsx';
import estilos from './EmConstrucao.module.css';

export function EmConstrucao({ ticket, descricao }) {
  return (
    <Cartao className={estilos.cartao}>
      <p className={estilos.etiqueta}>Em construção · {ticket}</p>
      <p>{descricao}</p>
    </Cartao>
  );
}

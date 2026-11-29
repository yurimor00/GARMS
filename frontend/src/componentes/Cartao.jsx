// Cartão branco com borda e sombra: a «caixa» base das listas e dos painéis.
import estilos from './Cartao.module.css';

export function Cartao({ as: Elemento = 'div', className = '', ...resto }) {
  return <Elemento className={`${estilos.cartao} ${className}`} {...resto} />;
}

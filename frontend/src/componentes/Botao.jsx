// Botão da app. variante: 'primario' (ação principal do ecrã), 'secundario' ou 'perigo' (eliminar).
// Com «para», é um link (react-router) com o aspeto de botão.
import { Link } from 'react-router-dom';
import estilos from './Botao.module.css';

export function Botao({ variante = 'primario', para, larguraTotal = false, className = '', type = 'button', ...resto }) {
  const classes = [estilos.botao, estilos[variante], larguraTotal ? estilos.larguraTotal : '', className]
    .filter(Boolean)
    .join(' ');
  if (para) return <Link to={para} className={classes} {...resto} />;
  return <button type={type} className={classes} {...resto} />;
}

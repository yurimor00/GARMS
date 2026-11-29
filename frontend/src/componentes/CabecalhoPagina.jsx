// Título de cada página, com uma ação opcional à direita (ex.: botão «Adicionar»).
import estilos from './CabecalhoPagina.module.css';

export function CabecalhoPagina({ titulo, subtitulo, acao }) {
  return (
    <header className={estilos.cabecalho}>
      <div>
        <h1 className={estilos.titulo}>{titulo}</h1>
        {subtitulo && <p className={estilos.subtitulo}>{subtitulo}</p>}
      </div>
      {acao}
    </header>
  );
}

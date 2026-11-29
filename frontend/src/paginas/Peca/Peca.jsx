// Detalhe de uma peça (rota /pieces/:idPeca). Provisório: F2 (SCRUM-112).
import { useParams } from 'react-router-dom';
import { CabecalhoPagina, EmConstrucao } from '../../componentes';

export function Peca() {
  const { idPeca } = useParams();
  return (
    <>
      <CabecalhoPagina titulo="Peça" subtitulo={`#${idPeca}`} />
      <EmConstrucao
        ticket="SCRUM-112 (F2)"
        descricao="Ver a peça (api.pecas.obter), editar, eliminar com confirmação e marcar como favorita."
      />
    </>
  );
}

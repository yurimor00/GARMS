// Conjuntos (rota /outfits/*). Provisório: F4 (SCRUM-114).
// As sub-rotas (/outfits/new, /outfits/:idConjunto) ficam aqui dentro, com <Routes>, sem mexer no App.jsx.
import { CabecalhoPagina, EmConstrucao } from '../../componentes';

export function Conjuntos() {
  return (
    <>
      <CabecalhoPagina titulo="Conjuntos" />
      <EmConstrucao
        ticket="SCRUM-114 (F4)"
        descricao="Lista dos conjuntos (api.conjuntos.listar), criar com 2 ou mais peças, editar, eliminar e favorito."
      />
    </>
  );
}

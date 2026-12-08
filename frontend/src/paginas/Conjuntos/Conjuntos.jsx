// Conjuntos (rota /outfits/*): sub-rotas do domínio de conjuntos (SCRUM-74 / SCRUM-75).
import { Route, Routes } from 'react-router-dom';
import { CabecalhoPagina, EmConstrucao } from '../../componentes';
import { CriarConjunto } from './CriarConjunto.jsx';
import { NaoEncontrada } from '../NaoEncontrada/NaoEncontrada.jsx';

// Conjuntos (rota /outfits/*): listagem, criação (SCRUM-74) e consulta (SCRUM-75).
import { DetalheConjunto } from './DetalheConjunto.jsx';
import { ListaConjuntos } from './ListaConjuntos.jsx';

export function Conjuntos() {
  return (
    <Routes>
      <Route index element={<ListaConjuntos />} />
      <Route path="new" element={<CriarConjunto />} />
      <Route path=":idConjunto" element={<DetalheConjunto />} />
      <Route path="*" element={<NaoEncontrada />} />
    </Routes>
  );
}


import { Route, Routes } from 'react-router-dom';
import { CabecalhoPagina, EmConstrucao } from '../../componentes';
import { CriarConjunto } from './CriarConjunto.jsx';
import { NaoEncontrada } from '../NaoEncontrada/NaoEncontrada.jsx';
import { EditarConjunto } from './EditarConjunto.jsx';
import { DetalheConjunto } from './DetalheConjunto.jsx';
import { ListaConjuntos } from './ListaConjuntos.jsx';

export function Conjuntos() {
  return (
    <Routes>
      <Route index element={<ListaConjuntos />} />
      <Route path="new" element={<CriarConjunto />} />
      <Route path=":idConjunto/edit" element={<EditarConjunto />} />  
      <Route path=":idConjunto" element={<DetalheConjunto />} />
      <Route path="*" element={<NaoEncontrada />} />
    </Routes>
  );
}


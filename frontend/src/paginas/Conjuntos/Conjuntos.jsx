// Conjuntos (rota /outfits/*), F4 (SCRUM-114): lista, criar, detalhe e editar, cada um na sua sub-rota.
import { Route, Routes } from 'react-router-dom';
import { NaoEncontrada } from '../NaoEncontrada/NaoEncontrada.jsx';
import { CriarConjunto } from './CriarConjunto.jsx';
import { DetalheConjunto } from './DetalheConjunto.jsx';
import { EditarConjunto } from './EditarConjunto.jsx';
import { Estatisticas } from './Estatisticas.jsx';
import { Historico } from './Historico.jsx';
import { ListaConjuntos } from './ListaConjuntos.jsx';

export function Conjuntos() {
  return (
    <Routes>
      <Route index element={<ListaConjuntos />} />
      <Route path="new" element={<CriarConjunto />} />
      <Route path="history" element={<Historico />} />
      <Route path="stats" element={<Estatisticas />} />
      <Route path=":idConjunto/edit" element={<EditarConjunto />} />
      <Route path=":idConjunto" element={<DetalheConjunto />} />
      <Route path="*" element={<NaoEncontrada />} />
    </Routes>
  );
}
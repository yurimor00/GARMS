// Rotas da app. Ficheiro PARTILHADO: já tem uma rota para cada página do MVP, por isso quem faz uma
// página não precisa de mexer aqui. Rotas com «/*» (peças, conjuntos) deixam a página definir as suas
// sub-rotas dentro da própria pasta (ex.: /outfits/new, /outfits/9).
import { Route, Routes } from 'react-router-dom';
import { FornecedorApi } from './api/ContextoApi.jsx';
import { ExigirSessao } from './autenticacao/ExigirSessao.jsx';
import { Layout } from './componentes';
import { AdicionarPeca } from './paginas/AdicionarPeca/AdicionarPeca.jsx';
import { Conjuntos } from './paginas/Conjuntos/Conjuntos.jsx';
import { GuardaRoupa } from './paginas/GuardaRoupa/GuardaRoupa.jsx';
import { Hoje } from './paginas/Hoje/Hoje.jsx';
import { NaoEncontrada } from './paginas/NaoEncontrada/NaoEncontrada.jsx';
import { Peca } from './paginas/Peca/Peca.jsx';
import { Perfil } from './paginas/Perfil/Perfil.jsx';

export function App({ api }) {
  return (
    <ExigirSessao>
      <FornecedorApi api={api}>
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<Hoje />} />
            <Route path="wardrobe" element={<GuardaRoupa />} />
            <Route path="pieces/new" element={<AdicionarPeca />} />
            <Route path="pieces/:idPeca" element={<Peca />} />
            <Route path="outfits/*" element={<Conjuntos />} />
            <Route path="profile" element={<Perfil />} />
            <Route path="*" element={<NaoEncontrada />} />
          </Route>
        </Routes>
      </FornecedorApi>
    </ExigirSessao>
  );
}

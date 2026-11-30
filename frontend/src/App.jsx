// Rotas da app. Ficheiro PARTILHADO: já tem uma rota para cada página do MVP, por isso quem faz uma
// página não precisa de mexer aqui. Rotas com «/*» (peças, conjuntos) deixam a página definir as suas
// sub-rotas dentro da própria pasta (ex.: /outfits/new, /outfits/9).
import { Route, Routes, useMatch } from 'react-router-dom';
import { FornecedorApi } from './api/ContextoApi.jsx';
import { ExigirSessao } from './autenticacao/ExigirSessao.jsx';
import { Layout } from './componentes';
import { AdicionarPeca } from './paginas/AdicionarPeca/AdicionarPeca.jsx';
import { Conjuntos } from './paginas/Conjuntos/Conjuntos.jsx';
import { GuardaRoupa } from './paginas/GuardaRoupa/GuardaRoupa.jsx';
import { Hoje } from './paginas/Hoje/Hoje.jsx';
import { Inicio } from './paginas/Inicio/Inicio.jsx';
import { NaoEncontrada } from './paginas/NaoEncontrada/NaoEncontrada.jsx';
import { Peca } from './paginas/Peca/Peca.jsx';
import { Perfil } from './paginas/Perfil/Perfil.jsx';

// Todas as páginas exigem sessão, menos «/» (SCRUM-118): sem sessão, «/» mostra a página inicial
// pública em vez de abrir o login; com sessão, é o ecrã Hoje.
// Um só elemento para todas as rotas: mudar de página não volta a montar a moldura nem a API.
function AreaPrivada({ api }) {
  const naRaiz = useMatch('/');
  return (
    <ExigirSessao semSessao={naRaiz ? <Inicio /> : undefined}>
      <FornecedorApi api={api}>
        <Layout />
      </FornecedorApi>
    </ExigirSessao>
  );
}

export function App({ api }) {
  return (
    <Routes>
      <Route element={<AreaPrivada api={api} />}>
        <Route index element={<Hoje />} />
        <Route path="wardrobe" element={<GuardaRoupa />} />
        <Route path="pieces/new" element={<AdicionarPeca />} />
        <Route path="pieces/:idPeca" element={<Peca />} />
        <Route path="outfits/*" element={<Conjuntos />} />
        <Route path="profile" element={<Perfil />} />
        <Route path="*" element={<NaoEncontrada />} />
      </Route>
    </Routes>
  );
}

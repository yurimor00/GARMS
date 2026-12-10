// Moldura de todas as páginas: marca GARMS, navegação e o conteúdo da página (<Outlet />).
// Mobile-first: no telemóvel a navegação fica em baixo; a partir de 900 px passa a barra lateral.
// No topo do conteúdo, a faixa dos alertas meteorológicos que chegam pelo /ws (SUG-06, SCRUM-103).
import { NavLink, Outlet } from 'react-router-dom';
import { config } from '../config.js';
import { useReporPosicao } from '../navegacao/useReporPosicao.js';
import { useAlertasMeteo } from '../tempoReal/useAlertasMeteo.js';
import { FaixaAlertas } from './FaixaAlertas.jsx';
import estilos from './Layout.module.css';

const ICONES = {
  hoje: 'M12 3v2m0 14v2m9-9h-2M5 12H3m15.36-6.36-1.41 1.41M7.05 16.95l-1.41 1.41m12.72 0-1.41-1.41M7.05 7.05 5.64 5.64M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  guardaRoupa: 'M9 4 4 7l2 4 2-1v10h8V10l2 1 2-4-5-3a3 3 0 0 1-6 0Z',
  conjuntos: 'M4 5h7v7H4zM13 5h7v7h-7zM4 14h7v6H4zM13 14h7v6h-7z',
  perfil: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 9a7 7 0 0 1 14 0',
};

const DESTINOS = [
  { para: '/', texto: 'Hoje', icone: ICONES.hoje, fim: true },
  { para: '/wardrobe', texto: 'Guarda-roupa', icone: ICONES.guardaRoupa },
  { para: '/outfits', texto: 'Conjuntos', icone: ICONES.conjuntos },
  { para: '/profile', texto: 'Perfil', icone: ICONES.perfil },
];

function Icone({ caminho }) {
  return (
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={caminho} />
    </svg>
  );
}

export function Layout() {
  const { alertas, esconder } = useAlertasMeteo();
  // Ao recarregar, volta ao sítio da página onde se estava
  useReporPosicao();
  return (
    <div className={estilos.app}>
      <a href="#conteudo" className={estilos.saltar}>
        Saltar para o conteúdo
      </a>

      <aside className={estilos.lateral}>
        <div className={estilos.marca}>
          <span className={estilos.icone} aria-hidden="true">G.</span>
          <span className={estilos.wordmark}>GARMS</span>
        </div>

        <nav aria-label="Navegação principal" className={estilos.navegacao}>
          {DESTINOS.map(({ para, texto, icone, fim }) => (
            <NavLink key={para} to={para} end={fim}
              className={({ isActive }) => `${estilos.destino} ${isActive ? estilos.ativo : ''}`}>
              <Icone caminho={icone} />
              <span>{texto}</span>
            </NavLink>
          ))}
        </nav>

        {config.dadosFalsos && (
          <p className={estilos.avisoFalsos} title="VITE_DADOS_FALSOS=true">
            Dados falsos
          </p>
        )}
      </aside>

      <main id="conteudo" className={estilos.conteudo}>
        <FaixaAlertas alertas={alertas} aoEsconder={esconder} />
        <Outlet />
      </main>
    </div>
  );
}

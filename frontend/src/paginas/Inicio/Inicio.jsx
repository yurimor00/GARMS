// F0 Página inicial pública (SCRUM-118): o que vê quem abre a app sem sessão.
// Mockups no Figma: «Episódio 0 · Página inicial» (páginas Mobile e Desktop).
// Não chama a API: «Entrar» e «Criar conta» abrem o login do Auth0 (o registo com screen_hint=signup).
// Depois do login, volta a «/», que com sessão é o ecrã Hoje.
import { useAuth0 } from '@auth0/auth0-react';
import { Botao } from '../../componentes';
import estilos from './Inicio.module.css';
import calcas from './pecas/calcas.svg';
import casaco from './pecas/casaco.svg';
import parteDeCimaEscura from './pecas/parte-de-cima-escura.svg';
import parteDeCima from './pecas/parte-de-cima.svg';
import sapatos from './pecas/sapatos.svg';
import vestido from './pecas/vestido.svg';

// Os mesmos ícones da navegação (Layout.jsx), em traço
const DESTAQUES = [
  {
    titulo: 'O teu guarda-roupa digital',
    texto: 'Fotografa as tuas peças e encontra qualquer uma em segundos, por categoria, cor ou estação.',
    icone: 'M9 4 4 7l2 4 2-1v10h8V10l2 1 2-4-5-3a3 3 0 0 1-6 0Z',
    cor: estilos.iconeVerde,
  },
  {
    titulo: 'Conjuntos prontos a vestir',
    texto: 'Junta peças em conjuntos, marca os favoritos e regista o que usaste.',
    icone: 'M4 5h7v7H4zM13 5h7v7h-7zM4 14h7v6H4zM13 14h7v6h-7z',
    cor: estilos.iconeManteiga,
  },
  {
    titulo: 'O tempo do dia',
    texto: 'Vê o tempo que vai fazer e recebe alertas meteorológicos antes de escolheres o que vestir.',
    icone: 'M12 3v2m0 14v2m9-9h-2M5 12H3m15.36-6.36-1.41 1.41M7.05 16.95l-1.41 1.41m12.72 0-1.41-1.41M7.05 7.05 5.64 5.64M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
    cor: estilos.iconeCeu,
  },
];

const VOLTAR_A_INICIO = { appState: { returnTo: '/' } };

export function Inicio() {
  const { loginWithRedirect } = useAuth0();
  // «Entrar» aproveita a sessão que já exista no Auth0 (SSO): se houver, entra logo nessa conta.
  const entrar = () => loginWithRedirect(VOLTAR_A_INICIO);
  // «Criar conta» leva prompt=login: sem isto, uma sessão ainda aberta no Auth0 (cookie de login.garms.pt)
  // fazia o Auth0 devolver logo essa conta, sem mostrar o registo. O screen_hint só escolhe a página a mostrar.
  const criarConta = () =>
    loginWithRedirect({ ...VOLTAR_A_INICIO, authorizationParams: { screen_hint: 'signup', prompt: 'login' } });

  return (
    <div className={estilos.pagina}>
      <header className={estilos.topo}>
        <div className={estilos.marca}>
          <span className={estilos.icone} aria-hidden="true">G.</span>
          <span className={estilos.wordmark}>GARMS</span>
        </div>
        <div className={estilos.topoAcoes}>
          <button type="button" className={estilos.entrar} onClick={entrar}>
            Entrar
          </button>
          <span className={estilos.soDesktop}>
            <Botao onClick={criarConta}>Criar conta</Botao>
          </span>
        </div>
      </header>

      <main id="conteudo">
        <section className={estilos.hero} aria-labelledby="inicio-titulo">
          <div className={estilos.heroTexto}>
            <p className={estilos.sobretitulo}>Guarda-roupa digital</p>
            <h1 id="inicio-titulo" className={estilos.titulo}>
              O teu guarda-roupa, sempre contigo.
            </h1>
            <p className={estilos.descricao}>
              Fotografa as tuas peças, cria conjuntos e regista o que usaste, com o tempo do dia sempre à
              vista.
            </p>
            <div className={estilos.acoes}>
              <Botao onClick={criarConta}>Criar conta</Botao>
              <Botao variante="secundario" onClick={entrar}>
                Já tenho conta
              </Botao>
            </div>
          </div>
          <Exemplo />
        </section>

        <section className={estilos.destaques} aria-labelledby="inicio-destaques">
          <h2 id="inicio-destaques" className={estilos.subtitulo}>
            Como funciona
          </h2>
          <ul className={estilos.listaDestaques}>
            {DESTAQUES.map(({ titulo, texto, icone, cor }) => (
              <li key={titulo} className={estilos.destaque}>
                <span className={`${estilos.iconeDestaque} ${cor}`} aria-hidden="true">
                  <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor"
                    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d={icone} />
                  </svg>
                </span>
                <div>
                  <h3 className={estilos.destaqueTitulo}>{titulo}</h3>
                  <p className={estilos.destaqueTexto}>{texto}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>
      </main>

      <footer className={estilos.rodape}>
        <p>GARMS · Grupo 7 · Engenharia de Software · Universidade dos Açores · 2026/27</p>
      </footer>
    </div>
  );
}

// Ilustração do tempo do dia e de um conjunto. É decorativa (aria-hidden): no telemóvel é um cartão com 4 peças;
// no desktop, o painel verde com 6 peças, como no ecrã de login do Figma.
function Exemplo() {
  return (
    <div className={estilos.exemplo} aria-hidden="true">
      <div className={estilos.cartao}>
        <div className={estilos.cartaoTopo}>
          <div>
            <p className={estilos.legenda}>Hoje · Ponta Delgada</p>
            <p className={estilos.tempo}>19° · Aguaceiros</p>
          </div>
          <span className={estilos.chip}>Chuva à tarde</span>
        </div>
        <div className={estilos.pecas}>
          {[parteDeCima, calcas, casaco, sapatos].map((src) => (
            <img key={src} src={src} alt="" />
          ))}
        </div>
        <p className={estilos.motivo}>Alerta: aguaceiros fortes a partir das 15h.</p>
      </div>

      <div className={estilos.painel}>
        <div className={estilos.linha}>
          {[parteDeCima, casaco, vestido].map((src) => (
            <img key={src} src={src} alt="" />
          ))}
        </div>
        <div className={`${estilos.linha} ${estilos.linhaDesviada}`}>
          {[calcas, sapatos, parteDeCimaEscura].map((src) => (
            <img key={src} src={src} alt="" />
          ))}
        </div>
        <div className={estilos.cartaoPainel}>
          <p className={estilos.legenda}>O teu conjunto · Dia de chuva</p>
          <p className={estilos.conjunto}>T-shirt respirável, calças de ganga e casaco leve</p>
          <p className={estilos.motivoPainel}>Registado no teu histórico de hoje.</p>
        </div>
      </div>
    </div>
  );
}

// As páginas da app exigem sessão: sem sessão, abre a página de login do Auth0 e, depois do login,
// volta à página que se queria ver.
// Exceção (SCRUM-118): com «semSessao», quem não tem sessão vê esse conteúdo em vez de ir para o login.
// O App.jsx usa-o só na rota «/», para mostrar a página inicial pública.
import { useAuth0 } from '@auth0/auth0-react';
import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { ACarregar, EstadoErro } from '../componentes';

export function ExigirSessao({ children, semSessao }) {
  const { isLoading, isAuthenticated, error, loginWithRedirect } = useAuth0();
  const local = useLocation();
  const redirecionar = !semSessao;

  useEffect(() => {
    if (redirecionar && !isLoading && !isAuthenticated && !error) {
      loginWithRedirect({ appState: { returnTo: local.pathname + local.search } });
    }
  }, [redirecionar, isLoading, isAuthenticated, error, loginWithRedirect, local.pathname, local.search]);

  if (error) {
    return (
      <EstadoErro
        titulo="Não foi possível iniciar sessão"
        erro={error}
        aoTentarDeNovo={() => loginWithRedirect()}
      />
    );
  }
  if (isLoading) return <ACarregar texto="A iniciar sessão…" />;
  if (!isAuthenticated) return semSessao ?? <ACarregar texto="A iniciar sessão…" />;
  return children;
}

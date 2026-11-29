// Todas as páginas exigem sessão: sem sessão, abre a página de login do Auth0 e, depois do login,
// volta à página que se queria ver.
import { useAuth0 } from '@auth0/auth0-react';
import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { ACarregar, EstadoErro } from '../componentes';

export function ExigirSessao({ children }) {
  const { isLoading, isAuthenticated, error, loginWithRedirect } = useAuth0();
  const local = useLocation();

  useEffect(() => {
    if (!isLoading && !isAuthenticated && !error) {
      loginWithRedirect({ appState: { returnTo: local.pathname + local.search } });
    }
  }, [isLoading, isAuthenticated, error, loginWithRedirect, local.pathname, local.search]);

  if (error) {
    return (
      <EstadoErro
        titulo="Não foi possível iniciar sessão"
        erro={error}
        aoTentarDeNovo={() => loginWithRedirect()}
      />
    );
  }
  if (isLoading || !isAuthenticated) return <ACarregar texto="A iniciar sessão…" />;
  return children;
}

// Liga o Auth0 à app (Authorization Code Flow com PKCE, Universal Login em login.garms.pt).
// - audience: o access token é para a EAPI (https://garms.pt/api), que o valida em cada pedido.
// - Refresh tokens (rotação ligada na aplicação «GARMS Web»): o SDK renova o token sozinho.
// - Os tokens ficam em memória (não no localStorage), o que é mais seguro contra XSS.
// - Ao recarregar a página, a memória fica vazia e o refresh token perde-se. useRefreshTokensFallback faz o SDK
//   recuperar a sessão num iframe invisível em login.garms.pt (mesmo site que garms.pt, por isso o browser não
//   bloqueia os cookies), sem sair da página. Sem isto, recarregar mostrava a página inicial pública em «/» e
//   dava um salto pelo Auth0 nas outras. Exige a origem da app em «Allowed Web Origins» na aplicação do Auth0.
// - Depois do login, volta à página onde a pessoa estava (appState.returnTo).
import { Auth0Provider } from '@auth0/auth0-react';
import { useNavigate } from 'react-router-dom';
import { config } from '../config.js';
import { EstadoErro } from '../componentes';

export function FornecedorAuth0({ children }) {
  const navegar = useNavigate();
  const { dominio, clientId, audience } = config.auth0;

  if (!dominio || !clientId || !audience) {
    const erro = new Error(
      'Falta a configuração do Auth0: AUTH0_DOMAIN, AUTH0_AUDIENCE e AUTH0_SPA_CLIENT_ID no .env da raiz (ver CONTRIBUTING.md).',
    );
    return <EstadoErro titulo="App por configurar" erro={erro} />;
  }

  return (
    <Auth0Provider
      domain={dominio}
      clientId={clientId}
      authorizationParams={{ redirect_uri: window.location.origin, audience }}
      useRefreshTokens
      useRefreshTokensFallback
      onRedirectCallback={(appState) => navegar(appState?.returnTo ?? '/', { replace: true })}
    >
      {children}
    </Auth0Provider>
  );
}

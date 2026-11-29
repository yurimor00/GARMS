// Configuração pública da app (vem do .env da raiz através do vite.config.js).
// Nada disto é segredo: o clientId do SPA e o domínio do Auth0 ficam visíveis no browser de qualquer forma.

export const config = {
  auth0: {
    dominio: import.meta.env.VITE_AUTH0_DOMAIN,
    audience: import.meta.env.VITE_AUTH0_AUDIENCE,
    clientId: import.meta.env.VITE_AUTH0_CLIENT_ID,
  },
  dadosFalsos: import.meta.env.VITE_DADOS_FALSOS === 'true',
};

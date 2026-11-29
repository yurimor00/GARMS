// Disponibiliza a API às páginas: const api = useApi(); api.pecas.listar({ page: 1 }).
// Escolhe sozinho entre a EAPI (com o token do Auth0) e os dados falsos (VITE_DADOS_FALSOS=true).
import { useAuth0 } from '@auth0/auth0-react';
import { createContext, useContext, useMemo } from 'react';
import { config } from '../config.js';
import { criarCliente } from './cliente.js';
import { cenarioDoUrl, criarApiFalsa } from './falsos/index.js';
import { criarApiReal } from './recursos.js';

const ContextoApi = createContext(null);

/** @param {{ children: React.ReactNode, api?: object }} props  api: só nos testes, para injetar uma API própria */
export function FornecedorApi({ children, api: apiInjetada }) {
  const { getAccessTokenSilently, loginWithRedirect, user } = useAuth0();

  const api = useMemo(() => {
    if (apiInjetada) return apiInjetada;
    if (config.dadosFalsos) {
      // Os dados falsos usam o nome e o email da conta do Auth0 com que se entrou
      return criarApiFalsa({ cenario: cenarioDoUrl(), nome: user?.name, email: user?.email });
    }
    const pedir = criarCliente({
      // Em caso de 401, a segunda tentativa ignora a cache e pede mesmo um token novo
      obterToken: ({ forcarRenovacao }) =>
        getAccessTokenSilently(forcarRenovacao ? { cacheMode: 'off' } : undefined),
      aoPerderSessao: () => loginWithRedirect({ appState: { returnTo: window.location.pathname } }),
    });
    return criarApiReal(pedir);
    // O utilizador só muda com um login novo; não se recria a API a cada render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiInjetada, user?.sub]);

  return <ContextoApi.Provider value={api}>{children}</ContextoApi.Provider>;
}

/** @returns {ReturnType<typeof criarApiReal>} */
// O hook fica junto do fornecedor de propósito (usa o mesmo contexto); só afeta o «fast refresh» deste ficheiro
// eslint-disable-next-line react-refresh/only-export-components
export function useApi() {
  const api = useContext(ContextoApi);
  if (!api) throw new Error('useApi() tem de estar dentro de <FornecedorApi>');
  return api;
}

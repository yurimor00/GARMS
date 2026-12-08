// Configuração do Vite (desenvolvimento, build) e do Vitest (testes) do frontend.
//
// Variáveis: lidas do .env da RAIZ do repositório (o mesmo dos serviços). Só passam para o browser
// os valores públicos abaixo (define); o resto do .env (passwords, chaves) nunca chega ao código da app.
//   AUTH0_DOMAIN, AUTH0_AUDIENCE, AUTH0_SPA_CLIENT_ID  → login com o Auth0
//   VITE_DADOS_FALSOS                                  → true: a app usa dados falsos em vez da EAPI
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

const RAIZ = fileURLToPath(new URL('..', import.meta.url));

export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, RAIZ, ''), ...process.env };
  // Por omissão: dados falsos em desenvolvimento e nos testes, API real no build de produção
  const dadosFalsos = env.VITE_DADOS_FALSOS ?? (mode === 'production' ? 'false' : 'true');

  return {
    plugins: [react()],
    define: {
      'import.meta.env.VITE_AUTH0_DOMAIN': JSON.stringify(env.AUTH0_DOMAIN ?? 'login.garms.pt'),
      'import.meta.env.VITE_AUTH0_AUDIENCE': JSON.stringify(env.AUTH0_AUDIENCE ?? 'https://garms.pt/api'),
      'import.meta.env.VITE_AUTH0_CLIENT_ID': JSON.stringify(env.AUTH0_SPA_CLIENT_ID ?? ''),
      'import.meta.env.VITE_DADOS_FALSOS': JSON.stringify(dadosFalsos),
    },
    build: {
      // O bloco principal (React, router, Auth0, socket.io-client) tem ~630 kB, mas ~190 kB com gzip, que é o
      // que viaja
      chunkSizeWarningLimit: 700,
    },
    server: {
      // A porta tem de ser esta: é a que está autorizada no Auth0 (callback e logout)
      port: 5173,
      strictPort: true,
      // Mesmo endereço que em produção (o Traefik encaminha /api e /ws para a EAPI): sem CORS.
      // /ws: WebSocket dos alertas meteorológicos (SUG-06, SCRUM-103)
      proxy: {
        '/api': env.EAPI_URL_DEV ?? 'http://localhost:3000',
        '/ws': { target: env.EAPI_URL_DEV ?? 'http://localhost:3000', ws: true },
      },
    },
    test: {
      environment: 'jsdom',
      include: ['test/**/*.test.{js,jsx}'],
      coverage: {
        provider: 'v8',
        include: ['src/**/*.{js,jsx}'],
        // main.jsx só liga as peças (Auth0, router); é coberto pelos testes E2E
        exclude: ['src/main.jsx'],
        reporter: ['text', 'html', 'json-summary'],
        reportsDirectory: 'coverage',
      },
    },
  };
});

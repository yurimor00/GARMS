# Imagem do frontend: build do React (Vite) servido pelo nginx sem privilégios.
# O contexto do build é a RAIZ do repositório (o frontend é um workspace e o package-lock.json está na raiz):
#   docker build -f frontend/Dockerfile --build-arg AUTH0_SPA_CLIENT_ID=… -t garms-frontend .
# O que entra no contexto está em frontend/Dockerfile.dockerignore (o .env nunca entra).

# --- Build ---
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY frontend/package.json frontend/
RUN npm ci --workspace @garms/frontend --include-workspace-root=false --no-audit --no-fund
COPY frontend/ frontend/

# Valores PÚBLICOS do Auth0, postos no código no build (o browser vê-os de qualquer forma)
ARG AUTH0_DOMAIN=login.garms.pt
ARG AUTH0_AUDIENCE=https://garms.pt/api
ARG AUTH0_SPA_CLIENT_ID=
ENV AUTH0_DOMAIN=$AUTH0_DOMAIN \
    AUTH0_AUDIENCE=$AUTH0_AUDIENCE \
    AUTH0_SPA_CLIENT_ID=$AUTH0_SPA_CLIENT_ID \
    VITE_DADOS_FALSOS=false
# Sem clientId o login no Auth0 não funciona: o build falha em vez de publicar uma imagem partida
RUN test -n "$AUTH0_SPA_CLIENT_ID" || { \
      echo 'Erro: falta o build-arg AUTH0_SPA_CLIENT_ID (na CI: variável do repositório AUTH0_SPA_CLIENT_ID).' >&2; \
      exit 1; }
RUN npm run build -w @garms/frontend

# --- Imagem final: só os ficheiros estáticos ---
FROM nginxinc/nginx-unprivileged:stable-alpine
COPY frontend/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/frontend/dist /usr/share/nginx/html
# Corre como o utilizador nginx (não root), na porta 8080
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO /dev/null http://127.0.0.1:8080/health || exit 1

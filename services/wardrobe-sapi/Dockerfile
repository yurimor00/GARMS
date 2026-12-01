# Imagem da Wardrobe SAPI. O contexto do build é a RAIZ do repositório (por causa de packages/common):
#   docker build -f services/wardrobe-sapi/Dockerfile -t garms-wardrobe-sapi .

# --- Dependências de produção (só as da Wardrobe SAPI e do @garms/common) ---
FROM node:24-alpine AS dependencias
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/common/package.json packages/common/
COPY services/wardrobe-sapi/package.json services/wardrobe-sapi/
RUN npm ci --omit=dev --workspace @garms/wardrobe-sapi --include-workspace-root=false --no-audit --no-fund

# --- Imagem final ---
FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app

COPY --from=dependencias --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node package.json ./
COPY --chown=node:node packages/common/package.json packages/common/
COPY --chown=node:node packages/common/src packages/common/src
COPY --chown=node:node services/wardrobe-sapi/package.json services/wardrobe-sapi/
COPY --chown=node:node services/wardrobe-sapi/src services/wardrobe-sapi/src

# Nunca correr como root
USER node
EXPOSE 3002

# O Kubernetes usa as suas probes (/health/live e /health); isto é para o Docker/compose
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=3 \
  CMD wget -qO /dev/null http://127.0.0.1:3002/health/live || exit 1

# node diretamente (sem npm) para receber o SIGTERM e encerrar de forma limpa
CMD ["node", "services/wardrobe-sapi/src/server.js"]

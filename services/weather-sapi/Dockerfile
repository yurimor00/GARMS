# Imagem da Weather SAPI. O contexto do build é a RAIZ do repositório (por causa de packages/common):
#   docker build -f services/weather-sapi/Dockerfile -t garms-weather-sapi .

# --- Dependências de produção (só as da Weather SAPI e do @garms/common) ---
FROM node:24-alpine AS dependencias
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/common/package.json packages/common/
COPY services/weather-sapi/package.json services/weather-sapi/
RUN npm ci --omit=dev --workspace @garms/weather-sapi --include-workspace-root=false --no-audit --no-fund

# --- Imagem final ---
FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app

COPY --from=dependencias --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node package.json ./
COPY --chown=node:node packages/common/package.json packages/common/
COPY --chown=node:node packages/common/src packages/common/src
COPY --chown=node:node services/weather-sapi/package.json services/weather-sapi/
COPY --chown=node:node services/weather-sapi/src services/weather-sapi/src

# Nunca correr como root
USER node
EXPOSE 3003

# O Kubernetes usa as suas probes (/health/live e /health); isto é para o Docker/compose
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=3 \
  CMD wget -qO /dev/null http://127.0.0.1:3003/health/live || exit 1

# node diretamente (sem npm) para receber o SIGTERM e encerrar de forma limpa
CMD ["node", "services/weather-sapi/src/server.js"]

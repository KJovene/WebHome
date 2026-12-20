# syntax=docker/dockerfile:1
#
# Image de production de WebHome (guide : docs/DEPLOIEMENT.md).
#
#   docker build -t webhome .
#   docker run -p 3000:3000 -v webhome-data:/app/data \
#     -e SESSION_SECRET=… -e LOGIN_PASSWORD_HASH='$argon2id$…' -e AGENT_TOKEN=… \
#     -e PUBLIC_URL=https://hub.example.fr webhome
#
# Aucune variable n'est lue au build : l'image est configurée au démarrage. Le serveur refuse de
# démarrer si une variable obligatoire manque ou si LOGIN_PASSWORD_HASH n'est pas un hash argon2id.

ARG NODE_IMAGE=node:24-trixie-slim

# --- Dépendances de production seules (copiées dans l'image finale) ------------------------------
# Sans scripts d'installation : better-sqlite3 et @node-rs/argon2 fournissent leurs binaires
# précompilés (Linux glibc x64/arm64, choisis à l'exécution) ; aucun compilateur n'est nécessaire.
FROM ${NODE_IMAGE} AS prod-deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund

# --- Construction : front (Vite -> dist/web) puis serveur (tsc -> dist/server) --------------------
FROM ${NODE_IMAGE} AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY . .
RUN npm run build

# --- Exécution ----------------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS runner
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    DATA_DIR=/app/data

# Code en lecture seule (propriété de root) ; seul /app/data appartient à l'utilisateur `node`.
# `config/` est cherché par le serveur à deux niveaux au-dessus de dist/server/, soit /app/config.
COPY package.json ./
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY config ./config
RUN mkdir -p /app/data && chown node:node /app/data

USER node
VOLUME ["/app/data"]
EXPOSE 3000

# Route de santé publique, sans session. `node` sert de client HTTP (pas de curl dans l'image).
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --start-interval=2s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]

CMD ["node", "dist/server/index.js"]

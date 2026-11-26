FROM node:24-bookworm-slim AS base
# O Prisma precisa do OpenSSL para o engine de consultas
RUN apt-get update \
    && apt-get install -y --no-install-recommends openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app

# ── Desenvolvimento: código montado por volume, recarrega com tsx watch ──
FROM base AS dev
COPY package*.json ./
RUN npm install
COPY . .
RUN npx prisma generate
EXPOSE 3000
CMD ["npm", "run", "dev:docker"]

# ── Build de produção ──
# Um único `npm ci`, em sequência: instalar duas vezes em paralelo estoura a memória de um VPS de 1 GB.
FROM base AS build
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY prisma ./prisma
RUN npx prisma generate
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

# ── Produção: só o código compilado e as dependências de execução, sem root ──
FROM base AS prod
ENV NODE_ENV=production
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
COPY prisma ./prisma
USER node
EXPOSE 3000
# Aplica as migrations pendentes e sobe a API.
CMD ["sh", "-c", "node_modules/.bin/prisma migrate deploy && exec node dist/main.js"]

# ---- Base image ----
FROM node:20-bookworm-slim

# ---- System deps ----
RUN apt-get update && apt-get install -y \
ca-certificates \
&& rm -rf /var/lib/apt/lists/*

# ---- App dir ----
WORKDIR /app

# ---- Copy workspace manifests first (better caching) ----
COPY package.json package-lock.json ./
COPY brnr-api/package.json brnr-api/package.json
COPY brnr-contracts/package.json brnr-contracts/package.json

# ---- Install deps (workspace-aware) ----
RUN npm ci --omit=dev

# ---- Copy source ----
COPY brnr-api ./brnr-api
COPY brnr-contracts ./brnr-contracts

# ---- Build API ----
RUN npm run build -w brnr-api

# ---- Runtime ----
WORKDIR /app/brnr-api

ENV NODE_ENV=production
EXPOSE 3000

CMD ["node", "dist/main.js"]

# ---- Base image ----
FROM node:20-bookworm-slim AS base

RUN apt-get update && apt-get install -y \
  ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
COPY brnr-api/package.json brnr-api/package.json
COPY brnr-contracts/package.json brnr-contracts/package.json

# ---- Development stage ----
FROM base AS development

RUN npm ci
COPY brnr-api ./brnr-api
COPY brnr-contracts ./brnr-contracts

WORKDIR /app/brnr-api
ENV NODE_ENV=development
EXPOSE 3000

CMD ["npm", "run", "start:dev", "-w", "brnr-api"]

# ---- Production build ----
FROM base AS build

RUN npm ci --omit=dev
COPY brnr-api ./brnr-api
COPY brnr-contracts ./brnr-contracts
RUN npm run build -w brnr-api

# ---- Production runtime ----
FROM node:20-bookworm-slim AS production

RUN apt-get update && apt-get install -y ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app/brnr-api

COPY --from=build /app/brnr-api/dist ./dist
COPY --from=build /app/brnr-api/package.json ./
COPY --from=build /app/package.json /app/package.json
COPY --from=build /app/package-lock.json /app/package-lock.json
COPY --from=build /app/node_modules /app/node_modules
COPY --from=build /app/brnr-contracts /app/brnr-contracts

ENV NODE_ENV=production
EXPOSE 3000

CMD ["node", "dist/main.js"]

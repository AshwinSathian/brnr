# Build from the repo root: docker build -f brnr-api/Dockerfile \
#   --build-arg E2EE_SIGNER_FPS="$(cat /etc/brnr-e2ee/signer-fps)" \
#   --build-arg E2EE_MIN_VERSION="<deployed @brnr/e2ee version>" .
# The build fails unless the vendored @brnr/e2ee release verifies (plan §2.2).

# ---- Base image: verified vendor, workspace manifests ----
FROM node:24-bookworm-slim AS base

# openssh-client provides ssh-keygen for e2ee:verify.
RUN apt-get update && apt-get install -y --no-install-recommends \
  ca-certificates openssh-client \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json .npmrc ./
COPY brnr-api/package.json brnr-api/package.json
COPY brnr-contracts/package.json brnr-contracts/package.json
COPY brnr-crypto/package.json brnr-crypto/package.json
COPY brnr-mobile/package.json brnr-mobile/package.json
COPY brnr-web/package.json brnr-web/package.json
COPY vendor/ vendor/
COPY scripts/e2ee-verify.mjs scripts/e2ee-verify.mjs

ARG E2EE_SIGNER_FPS
ARG E2EE_MIN_VERSION
RUN E2EE_SIGNER_FPS="$E2EE_SIGNER_FPS" E2EE_MIN_VERSION="$E2EE_MIN_VERSION" \
  node scripts/e2ee-verify.mjs

# ---- Development stage ----
FROM base AS development

RUN npm ci --ignore-scripts -w brnr-api -w @brnr/contracts
COPY brnr-api ./brnr-api
COPY brnr-contracts ./brnr-contracts
RUN npm run build:contracts

WORKDIR /app/brnr-api
ENV NODE_ENV=development
EXPOSE 3000

CMD ["npm", "run", "start:dev", "-w", "brnr-api"]

# ---- Production build ----
FROM base AS build

RUN npm ci --ignore-scripts -w brnr-api -w @brnr/contracts
COPY brnr-api ./brnr-api
COPY brnr-contracts ./brnr-contracts
RUN npm run build:contracts && npm run build -w brnr-api

# ---- Production dependencies only ----
FROM base AS deps

RUN npm ci --ignore-scripts --omit=dev -w brnr-api -w @brnr/contracts

# ---- Production runtime ----
FROM node:24-bookworm-slim AS production

RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app/brnr-api

COPY --from=build /app/brnr-api/dist ./dist
COPY --from=build /app/brnr-api/package.json ./
COPY --from=build /app/package.json /app/package.json
COPY --from=deps /app/node_modules /app/node_modules
COPY --from=build /app/brnr-contracts/package.json /app/brnr-contracts/package.json
COPY --from=build /app/brnr-contracts/dist /app/brnr-contracts/dist

ENV NODE_ENV=production
EXPOSE 3000

CMD ["node", "dist/main.js"]

# Contributing to BRNR

Thank you for your interest in contributing! This document explains how to set up a local
development environment, how the monorepo is structured, and what every PR must satisfy.

---

## Local Development Setup

### Prerequisites

- Node.js 20.x (see `.nvmrc` — run `nvm use` if you have nvm)
- npm 10.x (bundled with Node 20)
- Redis 7.x running locally **or** Docker (see Docker Compose quickstart below)
- Expo CLI: `npm install -g expo-cli` (for mobile development)

### Docker Compose quickstart

```bash
# Start Redis (and the API in watch mode) in one command
docker compose up
```

The API will hot-reload on source changes. See `DEVELOPMENT.md` for full details.

### Manual setup (without Docker)

```bash
# 1. Install all workspace dependencies + build contracts
npm install

# 2. Start Redis (macOS with Homebrew)
brew services start redis

# 3. Copy the API env file and fill in secrets
cp brnr-api/.env.example brnr-api/.env

# 4. Start the API in dev mode
cd brnr-api && npm run start:dev

# 5. In a separate terminal, start the mobile app
cd brnr-mobile && npx expo start
```

---

## Monorepo Structure

```
brnr/                         root workspace (npm workspaces)
├── brnr-contracts/           Shared TypeScript types, event names, DTOs
│   └── src/                  → ws/, rest/, limits.ts, chat-id.ts
├── brnr-api/                 NestJS 11 backend
│   └── src/                  → auth/, chat/, matchmaking/, messages/, presence/, push/
└── brnr-mobile/              Expo SDK 54 / React Native app
    └── src/                  → api/, auth/, crypto/, hooks/, screens/, state/, styles/
```

**Why three packages?** `@brnr/contracts` is the single source of truth for all types
shared between the backend and the mobile client. It prevents type drift and documents every
API surface explicitly. Both `brnr-api` and `brnr-mobile` depend on it as a local workspace
package.

**When to run `npm -w @brnr/contracts run build`:** Any time you change anything in
`brnr-contracts/src/`. Both API and mobile reference the compiled output in `brnr-contracts/dist/`.
This is automatically done by `npm install` (via the `postinstall` script) and before all test/lint runs.

---

## Commit Conventions

We use [Conventional Commits](https://www.conventionalcommits.org/):

```
<type>(<optional scope>): <short description>
```

Allowed types:

| Type | When to use |
|---|---|
| `feat` | New user-facing feature |
| `fix` | Bug fix |
| `sec` | Security fix or hardening |
| `chore` | Build, CI, dependency, config changes |
| `docs` | Documentation only |
| `test` | Test additions or corrections |
| `refactor` | Code restructuring with no behaviour change |
| `perf` | Performance improvement |

Examples:

```
feat(chat): wire typing indicators
fix(auth): handle refresh token reuse correctly
sec(gateway): restrict WebSocket CORS to allowed origins
chore(ci): add separate contracts build job
```

Commitlint enforces this format via a Husky pre-commit hook. Your commit will be rejected
if the message doesn't match the pattern.

---

## Pull Request Requirements

Before opening a PR, confirm all of the following:

- [ ] `npm -w @brnr/contracts run build` exits 0
- [ ] `cd brnr-api && npx tsc --noEmit` exits 0
- [ ] `cd brnr-api && npm run lint` exits 0
- [ ] `cd brnr-api && npm test -- --passWithNoTests` exits 0
- [ ] `cd brnr-mobile && npm run typecheck` exits 0
- [ ] `cd brnr-mobile && npm run lint` exits 0
- [ ] `cd brnr-mobile && npm test -- --passWithNoTests` exits 0
- [ ] No new hardcoded UI strings — all user-visible text lives in `brnr-mobile/src/styles/microcopy.ts`
- [ ] No hardcoded hex colors — all colors come from `useAppTheme()` → `colors`
- [ ] New WebSocket event handlers apply `wsAllow(...)` rate limiting
- [ ] New HTTP routes have `@UseGuards(JwtAuthGuard)` or a documented public-route comment
- [ ] New Redis keys have explicit TTLs and are documented in the module's `redis-keys.ts`

---

## Running Tests

```bash
# All packages
npm test

# API only
cd brnr-api && npm test

# Mobile only
cd brnr-mobile && npm test

# Contracts typecheck
npm -w @brnr/contracts run typecheck
```

---

## Privacy Notes

These are hard constraints, not guidelines:

- **Never log** access tokens, refresh tokens, push tokens, wake tokens, plaintext message
  content, or cryptographic key material.
- **Never store PII** — no names, emails, phone numbers anywhere on the server.
- **Never send data** to third-party analytics or crash reporting services without explicit
  approval. Self-hosted GlitchTip is approved; Sentry cloud is not.
- All new Redis keys **must** have an explicit TTL (`EX` option). Never store without expiry.
- The files in `brnr-mobile/src/crypto/` are the highest-trust code in the project. Changes
  there require a security review comment explaining why the change is safe.

---

## Getting Help

Open a GitHub Discussion if you have questions about the architecture or want to propose a
feature before writing code. For security issues, see [SECURITY.md](SECURITY.md).

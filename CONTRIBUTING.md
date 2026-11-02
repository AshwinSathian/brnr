# Developing BRNR

BRNR is proprietary and its repository is private. The owner is the only author; outside
contributions are not accepted. This document records how to set up a local development
environment, how the monorepo is structured, and the checks every change must pass.

---

## Local Development Setup

### Prerequisites

- Node.js 24.19.0 exactly (see `.nvmrc`; run `nvm use` if you have nvm)
- npm 11.x (bundled with Node 24)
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
│   └── src/e2ee/             → shared brnr-e2ee caller flows (receive, send, recovery, delete, prekeys)
├── brnr-api/                 NestJS 11 backend
│   └── src/                  → auth/, chat/, devices/, messages/, presence/, push/
├── brnr-mobile/              Expo SDK 54 / React Native app
│   └── src/                  → api/, auth/, crypto/, hooks/, screens/, state/, styles/
└── brnr-web/                 React 19 / Vite PWA
    └── src/                  → api/, crypto/, components/, hooks/, pages/, state/
```

**Why four packages?** `@brnr/contracts` is the single source of truth for all types
shared across the backend and both clients, and it holds the one implementation of the
caller-side `brnr-e2ee` flows both clients use (`src/e2ee/`), so web and mobile cannot
drift into two different security implementations. The protocol itself is the
[`brnr-e2ee`](https://github.com/AshwinSathian/brnr-e2ee) package from npm.

**Installing.** `.npmrc` sets `ignore-scripts=true`, so no lifecycle script runs on install:

```bash
npm ci --ignore-scripts
npm audit signatures           # registry signatures and brnr-e2ee's provenance
npm run build:contracts        # downstream packages use the compiled dist/
npx husky                      # install the git hooks (prepare does not run)
```

Rebuild contracts whenever `brnr-contracts/src/` changes. To take a new library release:
bump the exact `brnr-e2ee` version in each workspace's `package.json`, run
`npm install --ignore-scripts`, read the library's CHANGELOG, then `npm run check:all`.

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

## Checks before every commit

GitHub Actions is manual-only and Dependabot is off, so these run locally. Confirm all of the following:

- [ ] `npm run check:all` exits 0 (this runs everything below plus `npm audit signatures`,
      the script tests and the licence audit; the pre-push hook runs it too)
- [ ] `npm -w @brnr/contracts run build` exits 0
- [ ] `cd brnr-api && npx tsc --noEmit` exits 0
- [ ] `cd brnr-api && npm run lint` exits 0
- [ ] `cd brnr-api && npm test -- --passWithNoTests` exits 0
- [ ] `cd brnr-mobile && npm run typecheck` exits 0
- [ ] `cd brnr-mobile && npm run lint` exits 0
- [ ] `cd brnr-mobile && npm test -- --passWithNoTests` exits 0
- [ ] `cd brnr-web && npm run typecheck` exits 0
- [ ] `cd brnr-web && npm run lint` exits 0
- [ ] `cd brnr-web && npm run test` exits 0
- [ ] No new hardcoded UI strings: all user-visible text lives in `brnr-mobile/src/styles/microcopy.ts`
- [ ] No hardcoded hex colors: all colors come from `useAppTheme()` → `colors`
- [ ] New WebSocket event handlers apply `wsAllow(...)` rate limiting
- [ ] New HTTP routes have `@UseGuards(JwtAuthGuard)` or a documented public-route comment
- [ ] New Redis keys have explicit TTLs and are documented in the module's `redis-keys.ts`

---

## Running Tests

```bash
# The full local gate
npm run check:all

# All package tests (api, mobile, web)
npm test

# API only
cd brnr-api && npm test

# Mobile only
cd brnr-mobile && npm test

# Web only
cd brnr-web && npm test

# Contracts typecheck
npm -w @brnr/contracts run typecheck
```

---

## Privacy Notes

These are hard constraints, not guidelines:

- **Never log** access tokens, refresh tokens, push tokens, wake tokens, plaintext message
  content, or cryptographic key material.
- **Never store PII**: no names, emails, phone numbers anywhere on the server.
- **Never send data** to third-party analytics or crash reporting services without explicit
  approval. BRNR ships no error-tracking SDK (Sentry and GlitchTip were removed).
- All new Redis keys **must** have an explicit TTL (`EX` option). Never store without expiry.
- The `brnr-e2ee` version pin, `brnr-contracts/src/e2ee/` and each
  client's adapter and KeyStore (`brnr-mobile/src/crypto/`, `brnr-web/src/crypto/`) are the
  highest-trust code in the project. Changes there
  require a security review comment explaining why the change is safe.

---

## Security issues

See [SECURITY.md](SECURITY.md).

# Developing BRNR

BRNR is proprietary and its repository is private. The owner is the only author; outside
contributions are not accepted. This document records how to set up a local development
environment, how the monorepo is structured, and the checks every change must pass.

---

## Local Development Setup

### Prerequisites

- Node.js 24.19.0 exactly (see `.nvmrc`; run `nvm use` if you have nvm)
- npm 11.x (bundled with Node 24)
- Redis 7+ running locally **or** Docker (see Docker Compose quickstart below)

`brnr-mobile` is paused and no longer compiles; nothing below builds or checks it.

### Docker Compose quickstart

```bash
# Start Redis (and the API in watch mode) in one command
docker compose up
```

The API will hot-reload on source changes. On the production machine, change the compose port
mappings first: :3000 is the live API. See `DEVELOPMENT.md` for full details.

### Manual setup (without Docker)

```bash
# 1. Install all workspace dependencies + build contracts (see "Installing" below)
npm ci --ignore-scripts && npm audit signatures && npm run build:contracts && npx husky

# 2. Start a dev Redis on 6379 (the .env.example default)
docker compose up -d redis

# 3. Copy the API env file and fill in secrets
cp brnr-api/.env.example brnr-api/.env

# 4. Start the API in dev mode (builds into dist-dev; :3000 is production on this machine)
cd brnr-api && PORT=3300 npm run start:dev

# 5. In a separate terminal, start the web app
cd brnr-web && npm run dev
```

---

## Monorepo Structure

```
brnr/                         root workspace (npm workspaces)
├── brnr-contracts/           Shared TypeScript types, event names, DTOs
│   └── src/                  → ws/, rest/, limits.ts, chat-id.ts
│   └── src/e2ee/             → shared brnr-e2ee caller flows (receive, send, recovery, delete, prekeys)
├── brnr-api/                 NestJS 12 backend
│   └── src/                  → auth/, chat/, common/, config/, devices/, health/, messages/, metrics/, presence/, redis/
├── brnr-mobile/              Expo SDK 54 / React Native app (paused)
│   └── src/                  → api/, auth/, crypto/, hooks/, screens/, state/, styles/
└── brnr-web/                 React 19 / Vite PWA
    └── src/                  → api/, chat/, components/, crypto/, hooks/, lib/, pages/, state/, styles/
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

Commitlint enforces this format via the Husky `commit-msg` hook, and the `pre-commit` hook runs
`npm test`. Your commit will be rejected if the message doesn't match the pattern.

---

## Checks before every commit

GitHub Actions is manual-only and Dependabot is off, so these run locally. Confirm all of the following:

- [ ] `npm run check:all` exits 0. The pre-push hook runs it. It covers `npm audit signatures`,
      the script tests, `scripts/web-tells.sh`, the contracts build, API lint/test/typecheck, web
      typecheck/lint/test, the licence audit and `npm run gates:web` (see below)
- [ ] Web UI uses the tokens in `brnr-web/src/index.css` and the classes in `brnr-web/src/ui.css`:
      no colour literals or pixel font sizes in TSX (`docs/design-system.md`)
- [ ] Changes that touch real sockets also pass `09-lifecycle`, `13-z-logic` and `14-z-ui` on the
      local test stack (DEVELOPMENT.md, "Local test stack")
- [ ] New WebSocket event handlers apply `wsAllow(...)` rate limiting
- [ ] New HTTP routes have `@UseGuards(JwtAuthGuard)` or a documented public-route comment
- [ ] New Redis keys have explicit TTLs and are documented in the module's `redis-keys.ts`

`npm run gates:web` (`scripts/web-gates.mjs`) builds the web app into a temporary directory, never
`dist`, and fails on any of:

- bundle budget (`scripts/bundle-budget.mjs`): main chunk `assets/index-*.js` ≤ 130 kB, service
  worker precache ≤ 800 KiB
- Lighthouse (mobile) on `/`, `/start` and `/privacy`: performance ≥ 95, accessibility 100, best
  practices ≥ 95
- the mocked Playwright suite, including the axe sweep

`node scripts/web-gates.mjs --no-e2e` skips the Playwright step.

---

## Running Tests

```bash
# The full local gate
npm run check:all

# All package tests (api, web)
npm test

# API only
cd brnr-api && npm test

# Web only
cd brnr-web && npm test

# Contracts typecheck
npm -w @brnr/contracts run typecheck
```

---

## Privacy Notes

These are hard constraints, not guidelines:

- **Never log** access tokens, refresh tokens, chat codes, plaintext message content, or
  cryptographic key material.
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

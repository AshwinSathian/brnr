# Developing BRNR

BRNR is free software under the AGPL-3.0 ([LICENSE](LICENSE)). Issues and pull requests are
welcome; for anything larger than a fix, open an issue first so the change can be agreed before
you build it. Contributions are accepted under the same licence: add a `Signed-off-by:` line to
each commit (`git commit -s`) to certify the [Developer Certificate of Origin](https://developercertificate.org/).
Report security issues privately, never in an issue: see [SECURITY.md](SECURITY.md).

GitHub Actions doesn't run on pull requests (it is manual-only), so the owner runs
`npm run check:all` on each one before merging. Run it yourself first.

This document records how to set up a local development environment, how the monorepo is
structured, and the checks every change must pass.

---

## Local Development Setup

### Prerequisites

- Node.js 24.19.0 exactly (see `.nvmrc`; run `nvm use` if you have nvm)
- npm 11.x (bundled with Node 24)

`brnr-mobile` is paused and no longer compiles; nothing below builds or checks it.

### Setup

```bash
# 1. Install all workspace dependencies + build contracts (see "Installing" below)
npm ci --ignore-scripts && npm audit signatures && npm run build:contracts && npx husky

# 2. Start brnr-worker (wrangler dev --local on :8792)
npm -w brnr-worker run dev -- --var ALLOWED_ORIGINS:http://localhost:5173

# 3. In a separate terminal, start the web app (Vite proxies /v1 to brnr-worker)
npm -w brnr-web run dev
```

---

## Monorepo Structure

```
brnr/                         root workspace (npm workspaces)
├── brnr-contracts/           Shared TypeScript types, event names, socket frames
│   └── src/                  → ws/, rest/, limits.ts, chat-id.ts
│   └── src/e2ee/             → shared brnr-e2ee caller flows (receive, send, recovery, delete, prekeys)
├── brnr-worker/              Cloudflare Worker backend, one ChatRoom Durable Object per chat
│   └── src/                  → index.ts, room.ts, store.ts, e2ee.ts, limits.ts, quota.ts, reports.ts, seal.ts
├── brnr-site/                Brand site (static Worker on brnr.ashwinsathian.com)
├── brnr-mobile/              Expo SDK 54 / React Native app (paused)
│   └── src/                  → api/, auth/, crypto/, hooks/, screens/, state/, styles/
└── brnr-web/                 React 19 / Vite PWA
    └── src/                  → api/, chat/, components/, crypto/, hooks/, lib/, pages/, state/, styles/
```

**Why a contracts package?** `@brnr/contracts` is the single source of truth for the types
shared by the backend and the clients, and it holds the one implementation of the
caller-side `brnr-e2ee` flows (`src/e2ee/`), so clients cannot drift into two different
security implementations. The protocol itself is the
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
fix(room): end a chat when its budget runs out
sec(worker): refuse a socket from a foreign origin
chore(ci): add separate contracts build job
```

Commitlint enforces this format via the Husky `commit-msg` hook, and the `pre-commit` hook runs
`npm test`. Your commit will be rejected if the message doesn't match the pattern.

---

## Checks before every commit

GitHub Actions is manual-only and Dependabot is off, so these run locally. Confirm all of the following:

- [ ] `npm run check:all` exits 0. The pre-push hook runs it. It covers `npm audit signatures`,
      an `npm audit` of the shipped workspaces' production dependencies (fails on high or critical),
      the script tests, `scripts/web-tells.sh`, the contracts build, brnr-worker's guards,
      typecheck and tests, web typecheck/lint/test, the licence audit and `npm run gates:web` (see below)
- [ ] Web UI uses the tokens in `brnr-web/src/index.css` and the classes in `brnr-web/src/ui.css`:
      no colour literals or pixel font sizes in TSX (`docs/design-system.md`)
- [ ] Changes that touch real sockets also pass `09-lifecycle`, `13-z-logic` and `14-z-ui` on the
      local test stack (DEVELOPMENT.md, "Local test stack")
- [ ] New socket events have a per-socket limit in the room, and new routes that reach a Durable
      Object go through the per-IP limit (`brnr-worker/src/limits.ts`)
- [ ] Anything a room stores fits the Blind storage decision (`docs/plans/cf-backend/PLAN.md`)

`npm run gates:web` (`scripts/web-gates.mjs`) builds the web app into a temporary directory, never
`dist`, and fails on any of:

- bundle budget (`scripts/bundle-budget.mjs`): main chunk `assets/index-*.js` ≤ 130 kB, service
  worker precache ≤ 800 KiB
- Lighthouse (mobile) on `/` and `/start`: performance ≥ 95, accessibility 100, best
  practices ≥ 95
- the mocked Playwright suite, including the axe sweep

`node scripts/web-gates.mjs --no-e2e` skips the Playwright step.

---

## Running Tests

```bash
# The full local gate
npm run check:all

# All package tests (web, worker)
npm test

# Worker only
npm -w brnr-worker test

# Web only
cd brnr-web && npm test

# Contracts typecheck
npm -w @brnr/contracts run typecheck
```

---

## Privacy Notes

These are hard constraints, not guidelines:

- **Never log** seat secrets, chat codes, plaintext message content, or cryptographic key
  material.
- **Never store PII**: no names, emails, phone numbers anywhere on the server.
- **Never send data** to third-party analytics or crash reporting services without explicit
  approval. BRNR ships no error-tracking SDK (Sentry and GlitchTip were removed).
- Everything a room stores **must** end with the chat: the room's purge alarm deletes it.
- The `brnr-e2ee` version pin, `brnr-contracts/src/e2ee/` and each
  client's adapter and KeyStore (`brnr-mobile/src/crypto/`, `brnr-web/src/crypto/`) are the
  highest-trust code in the project. Changes there
  require a security review comment explaining why the change is safe.

---

## Security issues

See [SECURITY.md](SECURITY.md).

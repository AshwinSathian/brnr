# Development Setup

## Prerequisites

- **Node.js 24.19.0** (`.nvmrc`) and npm 11

`brnr-mobile` is paused and no longer compiles. It still speaks the deleted Socket.IO API; its
own plan rewrites it.

---

## Start the backend and the web app

```bash
npm -w brnr-worker run dev -- --var ALLOWED_ORIGINS:http://localhost:5173   # brnr-worker on :8792
npm -w brnr-web run dev                                                      # Vite on :5173
```

Vite proxies `/v1` (sockets included) and `/__brnr` to brnr-worker. `wrangler dev --local` keeps
the Durable Objects' storage on disk under `brnr-worker/.wrangler/`.

---

## Running tests

```bash
# From repo root
npm run check:all                  # the full gate, as the pre-push hook runs it
npm -w @brnr/contracts run build   # rebuild contracts first
npm -w brnr-worker run check       # brnr-worker's guards and typecheck
npm -w brnr-worker test            # brnr-worker against wrangler dev --local
npm -w brnr-web test               # web unit tests (vitest)
npm run gates:web                  # bundle budget, Lighthouse and the mocked Playwright suite
```

---

## Verify the backend is healthy

```bash
curl http://127.0.0.1:8792/v1/health
```

---

## Web browser floor

`brnr-web` supports **Chrome/Edge 123, Safari 17.5 and Firefox 125** and newer. That floor gives the Popover API, CSS `light-dark()`, `<dialog>.showModal()`, `:focus-visible` and Web Locks, which the UI primitives in `brnr-web/src/components/ui` rely on. `brnr-web/vite.config.ts` sets `build.target` to the same list (`chrome123`, `edge123`, `safari17.5`, `firefox125`); change both together. Don't use CSS anchor positioning, View Transitions, `closedby` or `:has()`: they are above the floor.

Styling lives in two files: tokens in `brnr-web/src/index.css` (checked by `src/styles/contrast.test.ts`) and component/state classes in `brnr-web/src/ui.css` (logical properties only). New UI uses those classes and tokens, never colour literals or pixel font sizes in TSX.

## Live dist: builds switch what the next deploy sends

`npm -w brnr-web run deploy` uploads `brnr-web/dist` to the `brnr-web` Worker (`chat.brnr.ashwinsathian.com`). So:

- **Never run `npm -w brnr-web run build` mid-work.** It builds a release into `brnr-web/releases/` and switches `dist`, which the next `upload` sends live. Build only to deploy; undo with `scripts/rollback.sh web`.
- **`git push` runs `npm run check:all`** (the pre-push hook; `git commit` runs `npm test`). It never builds `dist`: build explicitly when you deploy (MAINTENANCE.md, "Releases and rollback"). The `build` script refuses to run off `main` or with uncommitted changes.
- **A check that runs git on a scratch repository unsets `git rev-parse --local-env-vars` first.** Hooks export `GIT_DIR` and `GIT_INDEX_FILE`; inherited, the scratch `git init` and `git add` write to the repository being pushed (its index, and `core.bare` from a worktree). `scripts/e2ee-1x-guard.sh` shows how, and its test holds it.

### Local test stack

The real-stack specs run against chat.brnr.'s two Workers as production runs them: one `wrangler dev` (wrangler@4.171.0, the pin every workspace uses) on 127.0.0.1:4175 serves brnr-web's e2e build (`dist-e2e`, never `dist`) with its `_headers` and its script, and brnr-worker runs behind the script's service binding (docs/plans/cf-backend, Worker-to-Worker). The app calls its own origin, so the CSP's `connect-src` is `'self'`. brnr-worker runs its production config, per-IP limits included, except `ALLOWED_ORIGINS` (the stack's origin), `SESSION_GRACE_SEC=5`, `DAILY_CHAT_CAP=100000` and `TURNSTILE=off` (the app asks for a Turnstile token only on chat.brnr.ashwinsathian.com). Its storage, logs and generated configs live in `brnr-web/.e2e/` (mode 700, gitignored).

```bash
bash scripts/e2e-stack.sh start     # build dist-e2e, start with empty storage
bash scripts/e2e-stack.sh stop
bash scripts/e2e-stack.sh restart   # stop and start, same storage, no rebuild (the chaos spec)
bash scripts/e2e-stack.sh reset     # stop, empty the storage, start: every chat is lost
bash scripts/e2e-stack.sh real      # start, run web-edge (C18), then 09, 13, 14, 15 and 16 on chromium, stop (C11)
node --test scripts/web-edge.test.mjs   # C18: the binding, the IP, assets and the CSP on this stack
```

The per-IP limit (10 room requests a minute) keys on `CF-Connecting-IP`, which reaches brnr-worker through the binding unchanged. `wrangler dev` fills in 127.0.0.1 only when a request has none, so the real-stack specs give each browser context its own address. `16-e2ee-v3` searches `brnr-web/.e2e/persist`, the Durable Objects' SQLite files, for the invite's psk and the messages' plaintext (C2's search).

The chaos suite is opt-in. It restarts the stack (`restart`), then wipes its storage (`reset`):

```bash
bash scripts/e2e-stack.sh start
cd brnr-web && E2E_LOCAL_STACK=1 E2E_CHAOS=1 E2E_BASE_URL=http://127.0.0.1:4175 npx playwright test tests/e2e/12-chaos.spec.ts --project=chromium
```

For day-to-day work, use the two dev servers above. `npm run gates:web` runs the mocked suite against its own temporary build and needs no stack.

# Development Setup

## Prerequisites

- **Node.js 24.19.0** (`.nvmrc`) and npm 11
- **Docker Desktop**, only for the containerised dev stack

`brnr-mobile` is paused and no longer compiles; its section below is kept for when it resumes.

---

## Start the backend (Redis + API)

```bash
docker compose up
```

This starts:
- `redis` — Redis 7 on `localhost:6379` with a health check
- `api` — NestJS API on `localhost:3000` with hot reload (source files are volume-mounted)

The API uses the values from `brnr-api/.env.example` as a baseline, with `REDIS_URL` overridden to point at the compose-managed Redis container.

On this machine the production API already owns 127.0.0.1:3000, so the compose API's `3000:3000` mapping collides with it, and the Redis `6379:6379` mapping collides with Homebrew Redis if that is running. Change the host ports (e.g. `"3300:3000"`) before you run it here.

To stop: `docker compose down`

To rebuild after dependency changes: `docker compose up --build`

---

## Start the mobile app (Expo, paused)

```bash
cd brnr-mobile
npx expo start
```

### Pointing at localhost

By default, the mobile app in development mode points to:

| Platform           | API host       |
|--------------------|----------------|
| iOS Simulator      | `127.0.0.1:3000` |
| Android Emulator   | `10.0.2.2:3000`  |
| Physical device    | needs explicit URL (see below) |

### Pointing at a physical device or public URL

Set `API_BASE_URL` and `WS_BASE_URL` in `brnr-mobile/app.config.ts` under `extra`, or use a Cloudflare Tunnel to expose your local API:

```bash
cloudflared tunnel --url http://localhost:3000
```

This gives you a public `https://xxx.trycloudflare.com` URL. Set it in `app.config.ts`:

```ts
extra: {
  API_BASE_URL: "https://xxx.trycloudflare.com",
  WS_BASE_URL: "https://xxx.trycloudflare.com",
}
```

Then restart Expo.

---

## Running tests

```bash
# From repo root
npm run check:all                  # the full gate, as the pre-push hook runs it
npm -w @brnr/contracts run build   # rebuild contracts first
npm -w brnr-api test               # API tests; the seat/Lua specs use db 15 of BRNR's Redis (brnr-jest:<rand>: keys)
npm -w brnr-web test               # web unit tests (vitest)
npm run gates:web                  # bundle budget, Lighthouse and the mocked Playwright suite
```

---

## Verify the API is healthy

```bash
curl http://localhost:3000/v1/health
# {"status":"ok","build":"dev","checks":{"redis":"ok"}}
```

---

## Web browser floor

`brnr-web` supports **Chrome/Edge 123, Safari 17.5 and Firefox 125** and newer. That floor gives the Popover API, CSS `light-dark()`, `<dialog>.showModal()`, `:focus-visible` and Web Locks, which the UI primitives in `brnr-web/src/components/ui` rely on. `brnr-web/vite.config.ts` sets `build.target` to the same list (`chrome123`, `edge123`, `safari17.5`, `firefox125`); change both together. Don't use CSS anchor positioning, View Transitions, `closedby` or `:has()`: they are above the floor.

Styling lives in two files: tokens in `brnr-web/src/index.css` (checked by `src/styles/contrast.test.ts`) and component/state classes in `brnr-web/src/ui.css` (logical properties only). New UI uses those classes and tokens, never colour literals or pixel font sizes in TSX.

## Live dist: builds switch what the next deploy sends

`npm -w brnr-web run deploy` uploads `brnr-web/dist` to the `brnr-web` Worker (`chat.brnr.ashwinsathian.com`). The PM2 API on `127.0.0.1:3000` is production too. So:

- **Never run `npm -w brnr-web run build` mid-work.** It builds a release into `brnr-web/releases/` and switches `dist`, which the next `upload` sends live. Build only to deploy; undo with `scripts/rollback.sh web`.
- **Never point tests at :3000.** It is production.
- **Never run `npm -w brnr-api run build` mid-work either.** It switches `brnr-api/dist` to a new release, which PM2 loads on its next restart. Undo with `scripts/rollback.sh api`.
- **`git push` runs `npm run check:all`** (the pre-push hook; `git commit` runs `npm test`). It never builds `dist`: build explicitly when you deploy (MAINTENANCE.md, "Releases and rollback"). Both `build` scripts refuse to run off `main` or with uncommitted changes.
- **A check that runs git on a scratch repository unsets `git rev-parse --local-env-vars` first.** Hooks export `GIT_DIR` and `GIT_INDEX_FILE`; inherited, the scratch `git init` and `git add` write to the repository being pushed (its index, and `core.bare` from a worktree). `scripts/e2ee-1x-guard.sh` shows how, and its test holds it.

- **`nest start` / `start:dev` build into `brnr-api/dist-dev`** (`tsconfig.dev.json`), never `dist`: `dist` is the symlink to the live release, and Nest deletes its outDir on start. On this machine the production API owns :3000, so give a dev API another `PORT`.

### Local test stack

The real-stack specs run against chat.brnr.'s two Workers as production runs them: one `wrangler dev` (wrangler@4.171.0, the pin brnr-web and brnr-worker share) on 127.0.0.1:4175 serves brnr-web's e2e build (`dist-e2e`, never `dist`) with its `_headers` and its script, and brnr-worker runs behind the script's service binding (docs/plans/cf-backend, Worker-to-Worker). The app calls its own origin, so the CSP's `connect-src` is `'self'`. brnr-worker runs its production config, per-IP limits included, except `ALLOWED_ORIGINS` (the stack's origin), `SESSION_GRACE_SEC=5` and `DAILY_CHAT_CAP=100000`. Its storage, logs and generated configs live in `brnr-web/.e2e/` (mode 700, gitignored).

```bash
bash scripts/e2e-stack.sh start     # build dist-e2e, start with empty storage
bash scripts/e2e-stack.sh stop
bash scripts/e2e-stack.sh restart   # stop and start, same storage, no rebuild (the chaos spec)
bash scripts/e2e-stack.sh reset     # stop, empty the storage, start: every chat is lost
bash scripts/e2e-stack.sh real      # start, run 09, 13, 14, 15 and 16 on chromium, stop (C11)
node --test scripts/web-edge.test.mjs   # C18: the binding, the IP, assets and the CSP on this stack
```

The per-IP limit (10 room requests a minute) keys on `CF-Connecting-IP`, which reaches brnr-worker through the binding unchanged. `wrangler dev` fills in 127.0.0.1 only when a request has none, so the real-stack specs give each browser context its own address. `16-e2ee-v3` searches `brnr-web/.e2e/persist`, the Durable Objects' SQLite files, for the invite's psk and the messages' plaintext (C2's search).

The chaos suite is opt-in. It restarts the stack (`restart`), then wipes its storage (`reset`):

```bash
bash scripts/e2e-stack.sh start
cd brnr-web && E2E_LOCAL_STACK=1 E2E_CHAOS=1 E2E_BASE_URL=http://127.0.0.1:4175 npx playwright test tests/e2e/12-chaos.spec.ts --project=chromium
```

For day-to-day work, `npm -w brnr-web run dev` proxies `/v1` (sockets included) and `/__brnr` to brnr-worker on :8792: start it with `npm -w brnr-worker run dev -- --var ALLOWED_ORIGINS:http://localhost:5173`. `npm run gates:web` runs the mocked suite against its own temporary build and needs no stack.

### Production on this machine

- The API listens on **127.0.0.1 only** (`BIND_HOST`, default `127.0.0.1`; the docker-compose dev API sets `0.0.0.0` inside its container). cloudflared is the only way in, which is what makes trusting `CF-Connecting-IP` from a loopback peer safe.
- `~/.cloudflared/config.yml` must target `http://127.0.0.1:3000`, never `localhost`, which can resolve to `::1`. After editing it: `launchctl kickstart -k gui/$(id -u)/com.brnr.cloudflared`.
- Deploy order: MAINTENANCE.md, "Releases and rollback".
- Logs in `~/.brnr/logs` rotate daily at 00:05 with one gzipped copy kept (≤ ~48 h): LaunchAgent `com.brnr.logrotate` → `~/.brnr/brnr-logrotate.sh` (copied from `scripts/brnr-logrotate.sh` by `scripts/server-setup.sh`; re-run that script after editing it). Not pm2-logrotate: it is global to PM2 and would rotate other projects' logs. They never contain chat codes: the API logs a per-process `cid` hash instead.

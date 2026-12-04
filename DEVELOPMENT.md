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

## Live dist: `npm -w brnr-web run build` is a deploy

`npm -w brnr-web run deploy` uploads `brnr-web/dist` to the `brnr-web` Worker (`chat.brnr.ashwinsathian.com`), and until S4 of `docs/plans/brand-site` PM2 also serves it on `127.0.0.1:4174` as the web rollback. The PM2 API on `127.0.0.1:3000` is production too. So:

- **Never run `npm -w brnr-web run build` mid-work.** It builds a release into `brnr-web/releases/` and switches `dist` to it, so the live site changes on the next request. Build only to deploy; undo with `scripts/rollback.sh web`.
- **Never point tests at :3000 or :4174.** Both are production.
- **Never run `npm -w brnr-api run build` mid-work either.** It switches `brnr-api/dist` to a new release, which PM2 loads on its next restart. Undo with `scripts/rollback.sh api`.
- **`git push` runs `npm run check:all`** (the pre-push hook; `git commit` runs `npm test`). It never builds `dist`: build explicitly when you deploy (MAINTENANCE.md, "Releases and rollback"). Both `build` scripts refuse to run off `main` or with uncommitted changes.

- **`nest start` / `start:dev` build into `brnr-api/dist-dev`** (`tsconfig.dev.json`), never `dist`: `dist` is the symlink to the live release, and Nest deletes its outDir on start. On this machine the production API owns :3000, so give a dev API another `PORT`.

### Local test stack

The test API uses db 15 of BRNR's Redis (127.0.0.1:6380; production is db 0), on its own port, with its own key prefix and its own secrets. Port 3100 is taken by another app on this machine; use 3200.

`scripts/e2e-stack.sh` builds and runs it (outputs go to `dist-e2e`, never `dist`; logs, pids and the
throwaway secrets live in `brnr-api/.e2e/`, mode 700 and gitignored):

```bash
bash scripts/e2e-stack.sh start       # contracts, API and web into dist-e2e; API on :3200, web on :4175
bash scripts/e2e-stack.sh stop        # stop both
bash scripts/e2e-stack.sh api-stop    # stop the API only (the chaos specs use these two)
bash scripts/e2e-stack.sh api-start   # start it again with the same secrets, no rebuild
```

The test API runs with `JWT_ACCESS_TTL_SEC=60`, `SESSION_GRACE_SEC=5`, `REDIS_KEY_PREFIX=brnr-e2e:`
and CORS for :4175 only. Its secrets are kept across `api-stop`/`api-start`, so issued tokens stay
valid across a restart, as they do in production.

Then run Playwright from `brnr-web`. The mocked specs still open sockets to the test API, and all
test traffic shares one IP's hello/connect budget, so wait a minute before the real-socket specs:

```bash
cd brnr-web
E2E_BASE_URL=http://127.0.0.1:4175 npx playwright test --project=chromium
sleep 60
E2E_LOCAL_STACK=1 E2E_BASE_URL=http://127.0.0.1:4175 npx playwright test \
  tests/e2e/09-lifecycle.spec.ts tests/e2e/13-z-logic.spec.ts tests/e2e/14-z-ui.spec.ts --project=chromium
```

The chaos suite is opt-in. It restarts the test API (`e2e-stack.sh api-stop`/`api-start`) and BRNR's
Redis (`launchctl kickstart -k gui/$(id -u)/com.brnr.redis`). That Redis is the shared 6380
instance and keeps nothing, so **it drops every production chat too**:

```bash
E2E_LOCAL_STACK=1 E2E_CHAOS=1 npx playwright test tests/e2e/12-chaos.spec.ts --project=chromium
```

The test API listens on 127.0.0.1 and treats every request as coming from one IP, so its rate limits are shared by all your test browsers (5 new burners a minute). `09-lifecycle`, `13-z-logic`, `14-z-ui` and `12-chaos` give each browser context its own `CF-Connecting-IP` (a Playwright route adds it; the API trusts it from loopback, as it trusts cloudflared), so they don't exhaust that budget; the mocked specs still share one IP. `npm run gates:web` runs the mocked suite against its own temporary build and needs no stack. The jest Lua and REST specs run on db 15 of the same instance under a throwaway `brnr-jest:<random>:` prefix (`REDIS_TEST_URL` overrides the URL; any db but 15 is refused). Both connect as the `brnr-test` Redis user, which can only touch `brnr-jest:*` and `brnr-e2e:*` keys. Clean the test stack's keys with `export REDISCLI_AUTH=$(awk '$2=="brnr-test"{print substr($4,2)}' ~/.brnr/redis/auth.conf); redis-cli -p 6380 --user brnr-test -n 15 --scan --pattern 'brnr-e2e:*' | xargs redis-cli -p 6380 --user brnr-test -n 15 del`.

### Production on this machine

- The API and `serve` listen on **127.0.0.1 only** (`BIND_HOST`, default `127.0.0.1`; the docker-compose dev API sets `0.0.0.0` inside its container). cloudflared is the only way in, which is what makes trusting `CF-Connecting-IP` from a loopback peer safe.
- `~/.cloudflared/config.yml` must target `http://127.0.0.1:3000` and `http://127.0.0.1:4174`, never `localhost`, which can resolve to `::1`. After editing it: `launchctl kickstart -k gui/$(id -u)/com.brnr.cloudflared`.
- Deploy order: `npm run build:contracts` → `npm -w brnr-api run build && pm2 restart brnr-api` → `npm -w brnr-web run build`. Changing `brnr-web/ecosystem.config.cjs` also needs `pm2 delete brnr-web && pm2 start brnr-web/ecosystem.config.cjs && pm2 save`.
- Logs in `~/.brnr/logs` rotate daily at 00:05 with one gzipped copy kept (≤ ~48 h): LaunchAgent `com.brnr.logrotate` → `~/.brnr/brnr-logrotate.sh` (copied from `scripts/brnr-logrotate.sh` by `scripts/server-setup.sh`; re-run that script after editing it). Not pm2-logrotate: it is global to PM2 and would rotate other projects' logs. They never contain chat codes: the API logs a per-process `cid` hash instead, and `serve` runs with request logging off.

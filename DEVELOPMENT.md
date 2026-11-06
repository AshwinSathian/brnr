# Development Setup

## Prerequisites

- **Docker Desktop** (for the containerised stack)
- **Node.js 20+** and npm 10+ (for the mobile app)
- **Expo CLI** (`npm install -g expo-cli`) or `npx expo`

---

## Start the backend (Redis + API)

```bash
docker compose up
```

This starts:
- `redis` — Redis 7 on `localhost:6379` with a health check
- `api` — NestJS API on `localhost:3000` with hot reload (source files are volume-mounted)

The API uses the values from `brnr-api/.env.example` as a baseline, with `REDIS_URL` overridden to point at the compose-managed Redis container.

To stop: `docker compose down`

To rebuild after dependency changes: `docker compose up --build`

---

## Start the mobile app (Expo)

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
npm -w @brnr/contracts run build   # rebuild contracts first
npm -w brnr-api test               # API tests; the seat/Lua specs use the local Redis (brnr-jest:<rand>: keys)
npm -w brnr-web test               # Web unit tests (vitest)
```

---

## Verify the API is healthy

```bash
curl http://localhost:3000/v1/health
# {"status":"ok","checks":{"redis":"ok"}}
```

---

## Web browser floor

`brnr-web` supports **Chrome/Edge 123, Safari 17.5 and Firefox 125** and newer. That floor gives the Popover API, CSS `light-dark()`, `<dialog>.showModal()`, `:focus-visible` and Web Locks, which the UI primitives in `brnr-web/src/components/ui` rely on. `brnr-web/vite.config.ts` sets `build.target` to the same list (`chrome123`, `edge123`, `safari17.5`, `firefox125`); change both together. Don't use CSS anchor positioning, View Transitions, `closedby` or `:has()`: they are above the floor.

Styling lives in two files: tokens in `brnr-web/src/index.css` (checked by `src/styles/contrast.test.ts`) and component/state classes in `brnr-web/src/ui.css` (logical properties only). New UI uses those classes and tokens, never colour literals or pixel font sizes in TSX.

## Live dist: `npm -w brnr-web run build` is a deploy

PM2 serves `brnr-web/dist` as production (`brnr.ashwinsathian.com`), and the PM2 API on `127.0.0.1:3000` is production too. So:

- **Never run `npm -w brnr-web run build` mid-work.** It builds a release into `brnr-web/releases/` and switches `dist` to it, so the live site changes on the next request. Build only to deploy; undo with `scripts/rollback.sh web`.
- **Never point tests at :3000 or :4174.** Both are production.
- **Never run `npm -w brnr-api run build` mid-work either.** It switches `brnr-api/dist` to a new release, which PM2 loads on its next restart. Undo with `scripts/rollback.sh api`.
- **`git push` runs `npm run check:all`** (lint, tests, typecheck). It no longer builds `brnr-api/dist`: build the API explicitly when you deploy (`npm -w brnr-api run build && pm2 restart brnr-api`).

- **`nest start` / `start:dev` build into `brnr-api/dist-dev`** (`tsconfig.dev.json`), never `dist`: `dist` is the symlink to the live release, and Nest deletes its outDir on start. On this machine the production API owns :3000, so give a dev API another `PORT`.

### Local test stack

The test API uses db 15 of BRNR's Redis (127.0.0.1:6380; production is db 0), on its own port, with its own key prefix and its own secrets. Port 3100 is taken by another app on this machine; use 3200.

```bash
# 1. Contracts, then the API into dist-e2e (not dist)
npm run build:contracts
cd brnr-api
rm -rf dist-e2e && npx tsc -p tsconfig.build.json --outDir dist-e2e --tsBuildInfoFile dist-e2e/.tsbuildinfo

# 2. Start it: short token TTL, separate Redis namespace, throwaway secrets
R() { node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"; }
JWT_ACCESS_SECRET=$(R) JWT_REFRESH_SECRET=$(R) REPORT_BUNDLE_ENCRYPTION_KEY=$(R) \
PORT=3200 REDIS_URL="redis://brnr-test:$(awk '$2=="brnr-test"{print substr($4,2)}' ~/.brnr/redis/auth.conf)@127.0.0.1:6380/15" REDIS_KEY_PREFIX=brnr-e2e: \
JWT_ACCESS_TTL_SEC=60 SESSION_GRACE_SEC=5 NODE_ENV=development \
ALLOWED_ORIGIN=http://127.0.0.1:4175,http://localhost:4175 \
ALLOWED_WS_ORIGIN=http://127.0.0.1:4175,http://localhost:4175 \
node dist-e2e/main.js

# 3. In another shell: the web app built against it, previewed on :4175
cd brnr-web
VITE_API_BASE_URL=http://127.0.0.1:3200 VITE_WS_BASE_URL=http://127.0.0.1:3200 \
  npx vite build --outDir dist-e2e
npx vite preview --outDir dist-e2e --port 4175 --host 127.0.0.1

# 4. Run Playwright against it. The mocked specs still open sockets to the
#    test API, so run the real-socket specs (09-*) on their own, a minute
#    later: all test traffic shares one IP's hello/connect budget.
E2E_BASE_URL=http://127.0.0.1:4175 npx playwright test --project=chromium
sleep 60
E2E_LOCAL_STACK=1 E2E_BASE_URL=http://127.0.0.1:4175 npx playwright test tests/e2e/09-lifecycle.spec.ts --project=chromium
```

The test API listens on 127.0.0.1 and treats every request as coming from one IP, so its rate limits are shared by all your test browsers (5 new burners a minute). `09-lifecycle.spec.ts` gives each browser context its own `CF-Connecting-IP` (a Playwright route adds it; the API trusts it from loopback, as it trusts cloudflared), so it no longer exhausts that budget; the mocked specs still share one IP. The jest Lua and REST specs run on db 15 of the same instance under a throwaway `brnr-jest:<random>:` prefix (`REDIS_TEST_URL` overrides the URL; any db but 15 is refused). Both connect as the `brnr-test` Redis user, which can only touch `brnr-jest:*` and `brnr-e2e:*` keys. Clean the test stack's keys with `export REDISCLI_AUTH=$(awk '$2=="brnr-test"{print substr($4,2)}' ~/.brnr/redis/auth.conf); redis-cli -p 6380 --user brnr-test -n 15 --scan --pattern 'brnr-e2e:*' | xargs redis-cli -p 6380 --user brnr-test -n 15 del`.

### Production on this machine

- The API and `serve` listen on **127.0.0.1 only** (`BIND_HOST`, default `127.0.0.1`; the docker-compose dev API sets `0.0.0.0` inside its container). cloudflared is the only way in, which is what makes trusting `CF-Connecting-IP` from a loopback peer safe.
- `~/.cloudflared/config.yml` must target `http://127.0.0.1:3000` and `http://127.0.0.1:4174`, never `localhost`, which can resolve to `::1`. After editing it: `launchctl kickstart -k gui/$(id -u)/com.brnr.cloudflared`.
- Deploy order: `npm run build:contracts` → `npm -w brnr-api run build && pm2 restart brnr-api` → `npm -w brnr-web run build`. Changing `brnr-web/ecosystem.config.cjs` also needs `pm2 delete brnr-web && pm2 start brnr-web/ecosystem.config.cjs && pm2 save`.
- Logs in `~/.brnr/logs` rotate daily at 00:05 with one gzipped copy kept (≤ ~48 h): LaunchAgent `com.brnr.logrotate` → `~/.brnr/brnr-logrotate.sh` (copied from `scripts/brnr-logrotate.sh` by `scripts/server-setup.sh`; re-run that script after editing it). Not pm2-logrotate: it is global to PM2 and would rotate other projects' logs. They never contain chat codes: the API logs a per-process `cid` hash instead, and `serve` runs with request logging off.

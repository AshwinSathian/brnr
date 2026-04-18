# BRNR API

Minimal, real-time, burner chat backend for BRNR.

## What this service does

- **Real-time transport:** Socket.IO on the `/chat` namespace
- **Storage:** Redis only — no relational database
- **Message retention:** 24 hours, strictly enforced via Redis TTL
- **Auth:** JWT access tokens (15 min) + refresh tokens (30 days) with rotation
- **Push wake-up:** optional FCM (Android) + APNs (iOS), gated by `PUSH_ENABLED`
- **Rate limiting:** 120 req/min globally; stricter on auth endpoints (5–10 req/min)

Privacy guardrails baked into the codebase:

- **Never log message content** (plaintext or ciphertext) or auth tokens.
- Logs contain metadata only — chatId, messageId, deviceId, counts, timings.

---

## Architecture

```
brnr-api/src/
├── main.ts                    Entry point — binds to PORT (default 3000)
├── app.module.ts              Root module wiring
├── config/                    Zod-validated env schema (fails fast on bad config)
├── auth/                      JWT issuance, refresh rotation, Passport strategy
├── devices/                   Device registration + push token storage (Redis)
├── redis/                     Redis client module + typed helpers
├── messages/                  Message storage with TTL enforcement
├── chat/                      Socket.IO gateway (/chat namespace)
├── presence/                  Online/offline tracking (in-memory + Redis)
├── push/                      FCM + APNs providers, wakeup orchestration
└── health/                    GET /health liveness check
```

This is a **monorepo workspace** — `brnr-api` depends on the shared `@brnr/contracts` package (types, route constants, event names, DTOs). Always build contracts before the API.

---

## Prerequisites

- **Node.js** v20 LTS
- **npm** (workspace-aware, no separate installs per package)
- **Redis** 7+ (see options below)

---

## Install

From the repo root:

```bash
npm install
```

---

## Redis

### Option A — Homebrew (macOS, recommended for development)

```bash
brew install redis
brew services start redis   # starts now + auto-starts on login
redis-cli PING              # should return PONG
```

### Option B — Docker

```bash
docker run --name brnr-redis -p 6379:6379 -d redis:7.4.7-alpine
docker exec -it brnr-redis redis-cli PING
```

---

## Environment variables

Copy `.env.example` to `.env` and fill in the required values.

```bash
cp .env.example .env
```

Generate strong JWT secrets:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### Full reference

| Variable | Required | Default | Description |
|---|---|---|---|
| `NODE_ENV` | no | `development` | `development` \| `test` \| `production` |
| `PORT` | no | `3000` | HTTP + WebSocket listen port |
| `LOG_LEVEL` | no | `info` | `fatal` \| `error` \| `warn` \| `info` \| `debug` |
| `JWT_ACCESS_SECRET` | **yes** | — | ≥32 chars. Signs short-lived access tokens |
| `JWT_REFRESH_SECRET` | **yes** | — | ≥32 chars. Signs long-lived refresh tokens |
| `JWT_ACCESS_TTL_SEC` | no | `900` | Access token lifetime (seconds). Default: 15 min |
| `JWT_REFRESH_TTL_SEC` | no | `2592000` | Refresh token lifetime (seconds). Default: 30 days |
| `REDIS_URL` | **yes** | — | e.g. `redis://localhost:6379` |
| `REDIS_KEY_PREFIX` | no | `brnr:` | Namespace prefix for all Redis keys |
| `PUSH_ENABLED` | no | `false` | Enable push wake-up notifications |
| `PUSH_TTL_SEC` | no | `600` | Max seconds before a push expires. Must be ≤ message TTL (86400) |
| `FCM_PROJECT_ID` | if push | — | Firebase project ID (Android) |
| `FCM_CLIENT_EMAIL` | if push | — | Firebase service account email |
| `FCM_PRIVATE_KEY` | if push | — | Firebase service account PEM key |
| `APNS_TEAM_ID` | if push | — | Apple Developer Team ID |
| `APNS_KEY_ID` | if push | — | APNs auth key ID |
| `APNS_PRIVATE_KEY_P8` | if push | — | APNs private key (.p8 PEM content) |
| `APNS_TOPIC` | if push | — | APNs bundle ID (e.g. `com.brnr.mobile`) |
| `APNS_USE_SANDBOX` | no | `false` | Set `true` in dev / Expo Go environments |

> All env vars are validated at startup with Zod. The process exits immediately on any misconfiguration.

---

## Running locally

### Development (watch mode)

```bash
npm -w brnr-api run start:dev
```

### Production build + run

```bash
npm -w brnr-api run build
node brnr-api/dist/main.js
```

The API listens on **port 3000** by default.

---

## REST API

Base path: `/`

### Auth — `/auth`

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/auth/burner` | none | Create anonymous burner identity. Returns `accessToken` + `refreshToken`. Rate limited: 5/min |
| `POST` | `/auth/refresh` | none | Rotate tokens. Body: `{ refreshToken }`. Rate limited: 10/min |
| `GET` | `/auth/me` | Bearer | Returns authenticated user info |

### Devices — `/devices`

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/devices/register` | Bearer | Register device for push wake-up. Body: `{ deviceId, platform, token?, deviceName? }` |

### Health

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/health` | none | Liveness check. Returns `{ "ok": true }` |

---

## WebSocket — Socket.IO `/chat` namespace

Connect with a valid JWT in the handshake auth:

```js
const socket = io("wss://brnr-api.ashwinsathian.com/chat", {
  auth: { token: accessToken },
});
```

### Client → Server events

| Event | Description |
|---|---|
| `chat:client_hello` | Join a chat room. Required first event after connect |
| `chat:send_message` | Send a message to the room |
| `chat:delete_message` | Delete a specific message |
| `chat:panic_wipe` | Wipe all messages in the room instantly |
| `chat:prekey_bundle_publish` | Publish an E2E prekey bundle |
| `chat:prekey_bundle_request` | Request a participant's prekey bundle |

### Server → Client events

| Event | Description |
|---|---|
| `chat:server_hello` | Ack to `client_hello`, includes backlog of recent messages |
| `chat:message_created` | New message broadcast to all room participants |
| `chat:message_deleted` | Tombstone broadcast when a message is deleted |
| `chat:wiped` | Broadcast when the room is panic-wiped |
| `chat:participant_joined` | Another participant joined the room |
| `chat:prekey_bundle_response` | Response to a prekey bundle request |
| `chat:error` | Error payload sent back to the client |

---

## Scripts

All scripts run from the repo root via `-w brnr-api`:

```bash
npm -w brnr-api run build        # Build contracts + API (outputs to dist/)
npm -w brnr-api run start        # Start compiled build (production)
npm -w brnr-api run start:dev    # Start in watch mode (development)
npm -w brnr-api run start:debug  # Start with Node inspector + watch
npm -w brnr-api run lint         # ESLint
npm -w brnr-api run lint:fix     # ESLint with auto-fix
npm -w brnr-api run test         # Jest unit tests
npm -w brnr-api run test:watch   # Jest in watch mode
npm -w brnr-api run test:cov     # Jest with coverage report
npm -w brnr-api run test:e2e     # E2E tests (jest-e2e.json config)
npm -w brnr-api run format       # Prettier format
```

---

## Docker

Build and run from the repo root (the Dockerfile is workspace-aware):

```bash
docker build -f brnr-api/Dockerfile -t brnr-api .
docker run --rm -p 3000:3000 \
  --env-file brnr-api/.env \
  brnr-api
```

The image uses `node:20-bookworm-slim`, installs only production deps, compiles TypeScript, and runs `node dist/main.js`.

---

## Self-hosting (local machine → internet)

The API is currently hosted from a local Mac using **PM2** (process manager) + **Cloudflare Tunnel** (HTTPS/WebSocket proxy). This is cost-free and sufficient for beta.

### Stack

| Layer | Tool | Notes |
|---|---|---|
| Redis | Homebrew `brew services` | Already auto-starts on login |
| API process | PM2 | Auto-restarts on crash; resumes on login via launchd |
| Internet exposure | Cloudflare Tunnel (`cloudflared`) | Free, no bandwidth limits, native WebSocket/Socket.IO support, Cloudflare DDoS protection, no open firewall ports |

### Public URL

```
https://brnr-api.ashwinsathian.com
```

This is a **permanent URL** backed by a named Cloudflare Tunnel (`brnr`, id `7fbd8076-83de-4140-a17f-bc091a2bfeb3`). It does not change on restart.

### Check current status

```bash
bash ~/.brnr/brnr-status.sh
```

This prints the live PM2 table, a health-check result, and Redis status.

### After a code change

```bash
cd ~/Documents/Personal/brnr
npm -w brnr-api run build
pm2 restart brnr-api
```

### Manage the API process

```bash
pm2 list                    # Status table
pm2 logs brnr-api           # Live logs
pm2 restart brnr-api        # Restart after code changes
pm2 stop brnr-api           # Stop
pm2 start ecosystem.config.js  # Start from saved config
pm2 save                    # Persist process list for auto-start
```

### Manage the tunnel

```bash
# View live tunnel logs
tail -f ~/.brnr/logs/cloudflared.err.log

# Restart tunnel (and get a new URL)
launchctl unload ~/Library/LaunchAgents/com.brnr.cloudflared.plist
launchctl load  ~/Library/LaunchAgents/com.brnr.cloudflared.plist
sleep 6
grep -oE 'https://[a-zA-Z0-9-]+\.trycloudflare\.com' ~/.brnr/logs/cloudflared.err.log | tail -1
```

### launchd services (auto-start on login)

| plist | What it does |
|---|---|
| `~/Library/LaunchAgents/com.brnr.pm2.plist` | Runs `pm2 resurrect` at login to restore all saved processes |
| `~/Library/LaunchAgents/com.brnr.cloudflared.plist` | Starts the Cloudflare quick tunnel at login and keeps it alive |

### PM2 ecosystem config

The PM2 config lives at `brnr-api/ecosystem.config.js`. It sets `NODE_ENV=production`, caps memory restart at 512 MB, and writes logs to `~/.brnr/logs/`.

### Logs

| File | Purpose |
|---|---|
| `~/.brnr/logs/brnr-api.out.log` | API stdout |
| `~/.brnr/logs/brnr-api.err.log` | API stderr / errors |
| `~/.brnr/logs/cloudflared.err.log` | Tunnel URL + Cloudflare connection events |
| `~/.brnr/logs/pm2-startup.err.log` | PM2 auto-start output on login |

### Resource usage (idle)

| Service | RAM | CPU |
|---|---|---|
| Redis (Homebrew) | ~5 MB | ~0% |
| brnr-api (PM2) | ~90 MB | ~0% |
| cloudflared | ~20 MB | ~0% |

### Tunnel credentials

Stored in `~/.cloudflared/`:

| File | Purpose |
|---|---|
| `cert.pem` | Origin certificate — authorizes this machine to run tunnels on `ashwinsathian.com` |
| `7fbd8076-83de-4140-a17f-bc091a2bfeb3.json` | Tunnel credentials — keep secret, do not commit |
| `config.yml` | Tunnel config: maps `brnr-api.ashwinsathian.com` → `http://localhost:3000` |

---

## Troubleshooting

### Redis not running

Typical symptoms: API boot error `ECONNREFUSED 127.0.0.1:6379`, messages not persisting.

```bash
redis-cli PING                  # should return PONG
brew services restart redis     # restart if using Homebrew
```

### API not responding

```bash
pm2 list                        # check status column
pm2 logs brnr-api --lines 50    # look for startup errors
curl http://localhost:3000/health
```

Common causes:
- Missing or invalid env vars — check `pm2 logs` for Zod validation errors at startup
- Redis not reachable — see above
- Port already in use — change `PORT` in `.env`

### Tunnel URL changed after reboot

Run `bash ~/.brnr/brnr-status.sh` to get the new URL, then update it wherever the mobile app reads the API base URL (`brnr-mobile/src/config.ts`).

### Physical device can't reach the API

Simulators can use `http://localhost:3000`. Physical devices cannot. Use either:

- The Cloudflare tunnel URL (works over any internet connection)
- Your LAN IP: `http://192.168.x.x:3000` (same Wi-Fi only)

The API base URL for the mobile app is configured in `brnr-mobile/src/config.ts`.

### Expo cache / Metro stuck

```bash
rm -rf brnr-mobile/node_modules brnr-mobile/.expo brnr-mobile/.expo-shared
npm install
npm -w brnr-mobile run start -- --clear
```

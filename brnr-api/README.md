# BRNR API

Minimal, real-time, burner chat backend for BRNR.

## What this service does

- **Real-time transport:** Socket.IO on the `/chat` and `/matchmaking` namespaces
- **Storage:** Redis only — no relational database
- **Message retention:** 24 hours, strictly enforced via Redis TTL
- **Auth:** JWT access tokens (15 min) + refresh tokens (30 days) with rotation
- **Push wake-up:** optional FCM (Android) + APNs (iOS), gated by `PUSH_ENABLED`
- **Rate limiting:** 120 req/min globally; stricter on auth endpoints (5–10 req/min)
- **Custom chat IDs:** users can choose their own 12-character chat code; live room availability checks prevent joining full rooms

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
├── chat/                      Socket.IO gateway (/chat namespace) + REST availability endpoint
├── matchmaking/               Random chat queue + match orchestration (/matchmaking namespace)
├── presence/                  Online/offline tracking (in-memory roster + registry)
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

| Method | Path | Auth | Rate limit | Description |
|---|---|---|---|---|
| `POST` | `/auth/burner` | none | 5/min | Create anonymous burner identity. Returns `accessToken` + `refreshToken` |
| `POST` | `/auth/refresh` | none | 10/min | Rotate tokens. Body: `{ refreshToken }` |
| `GET` | `/auth/me` | Bearer | — | Returns authenticated user info |

### Devices — `/devices`

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/devices/register` | Bearer | Register device for push wake-up. Body: `{ deviceId, platform, token?, deviceName? }` |
| `PATCH` | `/devices/availability` | Bearer | Set random chat opt-in. Body: `{ deviceId, available }` |

### Chats — `/chats`

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/chats/:chatId/availability` | Bearer | Check live room occupancy. Returns `{ participantCount, status }` where `status` is `open` \| `waiting` \| `full` |

This endpoint powers the **custom chat ID** flow. Before connecting to a room with a user-chosen code, the client checks occupancy so it can show whether the room is free, has someone waiting, or is at capacity (2/2). The chatId must be a valid 12-character `[a-z0-9]` string; malformed IDs return `400`. The server is the final authority — the gateway rejects a third participant regardless of what the check returned.

### Health

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/health` | none | Liveness check. Returns `{ "ok": true }` |

---

## WebSocket — Socket.IO `/chat` namespace

Connect with a valid access token in the first `client_hello` payload (not in handshake auth — the token is sent as part of the event body).

### Client → Server events

| Event | Payload | Description |
|---|---|---|
| `chat:client_hello` | `{ accessToken, deviceId, chatId, participantId, since?, e2eeDeviceBundle? }` | Join a chat room. Required first event after connect |
| `chat:send_message` | `{ chatId, body, bodyType?, clientMessageId?, deleteTokenHash?, plaintextLen?, plaintextLenBucket? }` | Send a message to the room |
| `chat:delete_message` | `{ chatId, messageId, deleteToken? }` | Delete a specific message |
| `chat:panic_wipe` | `{ chatId }` | Wipe all messages in the room for all participants |
| `chat:prekey_bundle_publish` | `{ chatId, participantId, bundle }` | Publish an E2EE prekey bundle (Double Ratchet) |
| `chat:prekey_bundle_request` | `{ chatId, requesterParticipantId, targetParticipantId }` | Request a participant's prekey bundle |

### Server → Client events

| Event | Payload | Description |
|---|---|---|
| `chat:server_hello` | `{ ok, self, roster, sync }` | Ack to `client_hello`. Includes recent message backlog and current roster |
| `chat:message_created` | `MessageEnvelope` | New message broadcast to all room participants |
| `chat:message_deleted` | `DeleteEnvelope` | Tombstone broadcast when a message is deleted |
| `chat:wiped` | `{ chatId }` | Broadcast when the room is panic-wiped; all clients disconnect |
| `chat:participant_joined` | `{ chatId, participant }` | A new user joined the room |
| `chat:prekey_bundle_response` | `PrekeyBundleResponsePayloadV2` | Response to a prekey bundle request |
| `chat:error` | `{ code, message? }` | Error sent to the individual client |

### Error codes (`chat:error`)

| Code | Meaning |
|---|---|
| `UNAUTHENTICATED` | JWT missing, invalid, or expired |
| `DEVICE_NOT_REGISTERED` | Device ID not found for this user |
| `CHAT_FULL` | Room already has 2 distinct participants |
| `CHAT_WIPED` | Room was previously wiped and cannot be rejoined |
| `BAD_PAYLOAD` | Malformed event payload |
| `RATE_LIMITED` | Too many events from this client |
| `INTERNAL` | Server-side error |

---

## WebSocket — Socket.IO `/matchmaking` namespace

Allows users who opt in to be matched anonymously with a random stranger.

### Prerequisites

The user must have opted in via `PATCH /devices/availability` with `available: true`.

### Client → Server events

| Event | Payload | Description |
|---|---|---|
| `matchmaking:join_random_queue` | `{ accessToken, deviceId }` | Join the random match queue. Rate limited: 1 join per 5 seconds |
| `matchmaking:leave_random_queue` | `{ accessToken, deviceId }` | Leave the queue |
| `matchmaking:set_random_availability` | `{ accessToken, deviceId, available }` | Update opt-in preference |

### Server → Client events

| Event | Payload | Description |
|---|---|---|
| `matchmaking:random_queue_joined` | `{ estimatedWaitMs? }` | Confirmed in queue |
| `matchmaking:random_match_found` | `{ chatId, participantId, role }` | Match found. Client should connect to `/chat` with the provided `chatId` and `participantId` |
| `matchmaking:random_queue_left` | — | Confirmed left queue |
| `matchmaking:random_queue_error` | `{ code, message? }` | Error during matchmaking |

### Matchmaking error codes

| Code | Meaning |
|---|---|
| `NOT_OPTED_IN` | User has not set `available: true` |
| `ALREADY_IN_QUEUE` | User is already queued |
| `RATE_LIMITED` | Joined too recently (< 5 seconds) |
| `UNAUTHENTICATED` | Invalid JWT or unregistered device |
| `MATCH_EXPIRED` | A pending match was not claimed in time (60 s) |
| `INTERNAL` | Server-side error |

### Queue mechanics

- Queue entries expire automatically after **120 seconds** (prevents ghost entries from disconnected clients).
- Matching uses an atomic Lua script to prevent race conditions — no two clients can be matched to the same waiter.
- If a match is found but the waiter went offline, the match is held for **60 seconds** in Redis. When the waiter reconnects, the pending match is delivered immediately.
- Queue is capped at **1000 entries**; older entries are dropped on overflow.

---

## E2EE overview

BRNR uses a **Double Ratchet** protocol (similar to Signal) implemented with TweetNaCl.

1. On `server_hello`, each client publishes its prekey bundle to the in-memory store and requests its peer's bundle.
2. Once both bundles are exchanged, messages are encrypted client-side before sending and decrypted client-side on receipt.
3. The server stores only ciphertext; it cannot decrypt messages.
4. Prekey bundles are ephemeral (in-memory, 30-minute TTL) and tied to the chat room. They are never persisted to Redis.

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
pm2 list                          # Status table
pm2 logs brnr-api                 # Live logs
pm2 restart brnr-api              # Restart after code changes
pm2 stop brnr-api                 # Stop
pm2 start ecosystem.config.js     # Start from saved config
pm2 save                          # Persist process list for auto-start
```

### Manage the tunnel

```bash
# View live tunnel logs
tail -f ~/.brnr/logs/cloudflared.err.log

# Restart tunnel
launchctl unload ~/Library/LaunchAgents/com.brnr.cloudflared.plist
launchctl load  ~/Library/LaunchAgents/com.brnr.cloudflared.plist
```

### launchd services (auto-start on login)

| plist | What it does |
|---|---|
| `~/Library/LaunchAgents/com.brnr.pm2.plist` | Runs `pm2 resurrect` at login to restore all saved processes |
| `~/Library/LaunchAgents/com.brnr.cloudflared.plist` | Starts the Cloudflare tunnel at login and keeps it alive |

### PM2 ecosystem config

The PM2 config lives at `brnr-api/ecosystem.config.js`. It sets `NODE_ENV=production`, caps memory restart at 512 MB, and writes logs to `~/.brnr/logs/`.

### Logs

| File | Purpose |
|---|---|
| `~/.brnr/logs/brnr-api.out.log` | API stdout |
| `~/.brnr/logs/brnr-api.err.log` | API stderr / errors |
| `~/.brnr/logs/cloudflared.err.log` | Tunnel connection events |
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
| `cert.pem` | Origin certificate |
| `7fbd8076-83de-4140-a17f-bc091a2bfeb3.json` | Tunnel credentials — keep secret, do not commit |
| `config.yml` | Maps `brnr-api.ashwinsathian.com` → `http://localhost:3000` |

---

## Troubleshooting

### Redis not running

Typical symptoms: API boot error `ECONNREFUSED 127.0.0.1:6379`.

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

Common causes: missing/invalid env vars (Zod validation error at startup), Redis not reachable, port already in use.

### Tunnel URL changed after reboot

The named tunnel (`brnr`) uses a fixed subdomain — the URL does not change on reboot. If the tunnel fails to connect, check `~/.brnr/logs/cloudflared.err.log` and restart the launchd service.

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

# BRNR API

Minimal, real-time, burner chat backend for BRNR.

## What this service does

- Real-time transport: **Socket.IO** (`/chat` namespace)
- Storage: **Redis only** (no database)
- Message retention: **24 hours** (strict TTL)
- Push wake-up: optional (gated by `PUSH_ENABLED`)

Privacy guardrails:

- **Never log message content** (plaintext or ciphertext) or auth tokens.
- Logs should contain metadata only (chatId/messageId/deviceId, counts, timings).

## Prerequisites

- Node.js (LTS recommended)
- npm
- Redis (local or Docker)

## Install (workspace)

From the repo root:

```bash
npm install
```

## Running Redis (Docker)

From anywhere:

```bash
docker run --name brnr-redis -p 6379:6379 -d redis:7
```

Verify:

```bash
docker exec -it brnr-redis redis-cli PING
```

## Run the API

From the repo root:

```bash
npm -w brnr-api run start:dev
```

The API defaults to port **3000**.

## Environment variables

See `.env.example` in this package for the full list.

Common ones:

- `PORT` (default `3000`)
- `REDIS_URL` (default: local Redis)
- `REDIS_KEY_PREFIX` (optional; defaults to the prefix from `@brnr/contracts`)
- `LOG_LEVEL` (`info` by default)
- `PUSH_ENABLED` (`false` disables push)

## Useful scripts

From the repo root:

```bash
npm -w brnr-api run lint
npm -w brnr-api run test
npm -w brnr-api run build
```

## Troubleshooting

### Expo cache / Metro stuck (mobile)

If the mobile app is acting weird after dependency changes:

```bash
rm -rf brnr-mobile/node_modules brnr-mobile/.expo brnr-mobile/.expo-shared
npm install
npm -w brnr-mobile run start -- --clear
```

### Redis not running

Typical symptoms:

- API boot errors mentioning Redis connection refused
- Messages never appear / sync returns empty unexpectedly

Quick checks:

```bash
curl -sSf http://localhost:3000/health || true
redis-cli PING
```

If using Docker:

```bash
docker ps --filter "name=brnr-redis"
docker logs brnr-redis | tail -n 50
```

### API base URL issues (localhost vs LAN)

- **iOS/Android simulator** can usually use `http://localhost:3000`.
- **Physical devices** cannot reach your laptop via `localhost`.

Use your machine LAN IP (example):

- `http://192.168.0.10:3000`

In BRNR Mobile, this is configured in `brnr-mobile/src/config.ts`.

### Re-deployment steps

```bash
NODE_OPTIONS="--max_old_space_size=2048" npm ci
NODE_OPTIONS="--max_old_space_size=2048" npm -w @brnr/contracts run build
NODE_OPTIONS="--max_old_space_size=2048" npm -w brnr-api run build

sudo systemctl restart brnr-api
sudo systemctl status brnr-api --no-pager
sudo journalctl -u brnr-api -n 200 --no-pager
```

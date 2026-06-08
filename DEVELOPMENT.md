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
npm -w brnr-api test               # API tests (no Redis needed — uses in-memory mocks)
npm -w brnr-mobile test            # Mobile tests
```

---

## Verify the API is healthy

```bash
curl http://localhost:3000/v1/health
# {"ok":true,"redis":"up"}
```

# BRNR

**Burner chats. No accounts. No history.**

BRNR is an end-to-end encrypted ephemeral messaging app. Chats are identified by a short code — share the code, start talking, messages expire in 24 hours. There are no user accounts, no message history, and no server-side ability to read your messages.

---

## What's in this repo

| Package | Description |
|---|---|
| [`brnr-api`](brnr-api/) | NestJS backend — real-time WebSocket chat, REST auth/devices, Redis storage |
| [`brnr-mobile`](brnr-mobile/) | Expo React Native app — iOS and Android |
| [`brnr-contracts`](brnr-contracts/) | Shared TypeScript types, DTOs, event names, route constants |

This is an **npm workspace** monorepo. Install once from the root; packages share `node_modules`.

---

## How it works

1. **Create a chat** — tap "New Chat" to get a randomly generated 12-character code, or type your own. The code is your room.
2. **Share the code** — send it to the person you want to talk to.
3. **They join** — they enter the code and connect. Chat begins.
4. **Messages are ephemeral** — all messages expire after 24 hours. Either participant can panic-wipe the room at any time, instantly clearing everything for everyone.
5. **End-to-end encrypted** — once both participants connect, an in-memory Double Ratchet key exchange encrypts all subsequent messages. The server stores only ciphertext.

---

## Architecture

```
brnr/
├── brnr-contracts/      Shared types (built first — consumed by API and mobile)
├── brnr-api/            NestJS API + Socket.IO server
└── brnr-mobile/         Expo React Native client
```

### Communication

- **Auth + registration**: REST (HTTPS)
- **Real-time chat**: Socket.IO over WSS (`/chat` namespace)
- **Matchmaking** (random chat): Socket.IO over WSS (`/matchmaking` namespace)

### Storage

- **Redis only** — no relational database. All data expires automatically via TTL.
- **No plaintext message storage on-device** — decrypted text is held in memory only and discarded on disconnect.

---

## Quick start

### Prerequisites

- **Node.js** v20 LTS
- **Redis** 7+ (see [brnr-api/README.md](brnr-api/README.md) for setup options)
- **Expo Go** or a native build for the mobile app

### Install

```bash
npm install
```

This installs all workspace dependencies and builds the contracts package.

### Run the API

```bash
# Development (watch mode)
npm -w brnr-api run start:dev

# Production build + run
npm -w brnr-api run build
node brnr-api/dist/main.js
```

The API listens on **port 3000** by default. See [brnr-api/README.md](brnr-api/README.md) for full environment variable reference.

### Run the mobile app

```bash
npm -w brnr-mobile start
```

Then open Expo Go on a device, or press `i` / `a` for simulators. See [brnr-mobile/README.md](brnr-mobile/README.md) for API URL configuration.

### Build the contracts package

```bash
npm -w @brnr/contracts run build
```

This is run automatically by the `postinstall` script and by the API/mobile build scripts. Run it manually only after editing contract types.

---

## CI / Verification

```bash
npm run verify
```

Runs the full check suite in order:

1. Build contracts
2. Mobile: typecheck → lint → test
3. API: lint → test → build

CI runs the same pipeline on every push to `main` and on all pull requests (GitHub Actions).

---

## Scripts (root)

| Script | Description |
|---|---|
| `npm run verify` | Full CI suite (typecheck + lint + test + build across all packages) |
| `npm run typecheck` | TypeScript typecheck for all packages |
| `npm run lint` | ESLint for all packages |
| `npm run test` | Jest tests for all packages |
| `npm run build:contracts` | Build only the contracts package |

---

## Privacy principles

These are enforced in code, not just policy:

- **Never log message content.** Pino is configured to redact any `body`, `message`, `content`, or `ciphertext` fields. Logs contain metadata only (IDs, counts, timings).
- **Never log tokens.** Access tokens, refresh tokens, and push credentials are never written to logs.
- **Server cannot read messages.** Once both participants connect and exchange prekey bundles, all messages are E2EE. The server only stores ciphertext.
- **Decrypted text lives in memory only.** The mobile app never persists decrypted plaintext to disk or AsyncStorage.
- **Anonymous by default.** No email, phone number, or real identity is ever collected. Every user is a randomly generated UUID.

---

## Deployment

The API is currently self-hosted from a Mac using PM2 + Cloudflare Tunnel.

```
https://brnr-api.ashwinsathian.com
```

See [brnr-api/README.md — Self-hosting](brnr-api/README.md#self-hosting-local-machine--internet) for full details.

---

## Package docs

- [brnr-api/README.md](brnr-api/README.md) — API architecture, endpoints, env vars, deployment, troubleshooting
- [brnr-mobile/README.md](brnr-mobile/README.md) — Mobile app setup, UI conventions, builds
- [brnr-contracts/README.md](brnr-contracts/README.md) — Shared contracts: what's exported and how to use it

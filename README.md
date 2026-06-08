# BRNR

[![CI](https://github.com/AshwinSathian/brnr/actions/workflows/ci.yml/badge.svg)](https://github.com/AshwinSathian/brnr/actions/workflows/ci.yml)
[![License: AGPL-3.0](https://img.shields.io/badge/License-AGPL%20v3-blue.svg)](LICENSE)
[![Expo SDK](https://img.shields.io/badge/Expo%20SDK-54-000020?logo=expo&logoColor=white)](brnr-mobile/package.json)

**Burner chats. No accounts. No history.**

BRNR is an end-to-end encrypted ephemeral messaging app. Chats are identified by a 12-character code — share the code, start talking, messages expire in 24 hours. There are no user accounts, no message history, and no server-side ability to read your messages.

---

## Architecture

```mermaid
flowchart TD
    subgraph Mobile["brnr-mobile (Expo / React Native)"]
        UI[Chat UI]
        E2EE[E2EE layer\nX3DH + Double Ratchet v2]
        WS_Client[Socket.IO client]
        REST_Client[REST client]
        UI --> E2EE --> WS_Client
        UI --> REST_Client
    end

    subgraph Contracts["@brnr/contracts"]
        Types[Shared types\nEvent names · DTOs · Routes]
    end

    subgraph API["brnr-api (NestJS)"]
        Auth[Auth REST\n/v1/auth]
        Devices[Devices REST\n/v1/devices]
        Chats[Chats REST\n/v1/chats]
        ChatGW[Chat Gateway\nSocket.IO /chat]
        MatchGW[Matchmaking Gateway\nSocket.IO /matchmaking]
        Health[Health\n/v1/health]
        Push[Push service\nFCM / APNs]
    end

    subgraph Infra["Infrastructure"]
        Redis[(Redis 7\nAll state · auto-TTL)]
        Tunnel[Cloudflare Tunnel\nhttps://brnr-api.ashwinsathian.com]
    end

    REST_Client -->|HTTPS| Tunnel
    WS_Client -->|WSS| Tunnel
    Tunnel --> Auth & Devices & Chats & ChatGW & MatchGW & Health
    Auth & Devices & Chats & ChatGW & MatchGW --> Redis
    ChatGW --> Push
    Contracts -.->|imported by| Mobile
    Contracts -.->|imported by| API
```

### Key invariants

- **Redis-only persistence** — no relational database; all keys carry explicit TTLs.
- **Zero PII** — no email, phone, or real identity ever collected or stored.
- **Server-blind E2EE** — after X3DH handshake, the server stores ciphertext only.
- **Max 2 participants per chat** — simplifies E2EE audit surface.
- **AGPLv3** — modifications to server-side code must remain open.

---

## Quick start (Docker)

```bash
git clone https://github.com/AshwinSathian/brnr.git
cd brnr
docker compose up          # starts Redis + API with hot reload on :3000
```

Then start the mobile app:

```bash
cd brnr-mobile
npx expo start
```

See [DEVELOPMENT.md](DEVELOPMENT.md) for physical-device setup and Cloudflare Tunnel instructions.

---

## Manual setup

### Prerequisites

- **Node.js** v20 LTS + npm 10+
- **Redis** 7+ (local or via Docker)
- **Expo Go** or a development build for the mobile app

```bash
npm install                              # installs all workspaces, builds contracts
cp brnr-api/.env.example brnr-api/.env  # edit secrets
npm -w brnr-api run start:dev           # API on :3000
cd brnr-mobile && npx expo start        # Expo dev server
```

---

## Packages

| Package | Description |
|---|---|
| [`brnr-contracts`](brnr-contracts/) | Shared TypeScript types, DTOs, event names, route constants — source of truth |
| [`brnr-api`](brnr-api/) | NestJS 11 backend — REST auth/devices, Socket.IO chat + matchmaking, Redis |
| [`brnr-mobile`](brnr-mobile/) | Expo SDK 54 / React Native 0.81 — iOS + Android |

---

## CI / Verification

```bash
npm run verify
```

Runs in order: build contracts → mobile typecheck → mobile lint → mobile test → API lint → API test → API build.

GitHub Actions runs the same pipeline on every push to `main` and on all pull requests.

---

## Privacy principles

These are enforced in code, not just policy:

- **Never log message content.** Pino redacts `body`, `message`, `content`, `ciphertext`.
- **Never log tokens.** Access tokens, refresh tokens, push credentials — never written to logs.
- **Server cannot read messages.** E2EE kicks in after X3DH; only ciphertext reaches Redis.
- **Decrypted text lives in memory only.** Never persisted to disk or AsyncStorage.
- **Anonymous by default.** Every user is a randomly generated UUID.

---

## Links

- [DEVELOPMENT.md](DEVELOPMENT.md) — local setup, Docker, physical devices
- [SECURITY.md](SECURITY.md) — responsible disclosure + E2EE internals
- [CONTRIBUTING.md](CONTRIBUTING.md) — how to contribute
- [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) — community standards
- [brnr-api/README.md](brnr-api/README.md) — API reference, env vars, self-hosting
- [brnr-mobile/README.md](brnr-mobile/README.md) — mobile setup, builds
- [brnr-contracts/README.md](brnr-contracts/README.md) — contracts reference

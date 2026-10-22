# BRNR

[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178C6?logo=typescript&logoColor=white)](tsconfig.json)

**Burner chats. No accounts. No history.**

BRNR is an end-to-end encrypted ephemeral messaging app. Chats are identified by a 12-character code: share the code, start talking, messages expire in 24 hours. There are no user accounts, no message history, and no server-side ability to read your messages.

---

## Protocol

BRNR encrypts with `@brnr/e2ee` 1.0.0, a private library vendored as an owner-signed tarball in [`vendor/brnr-e2ee/`](vendor/brnr-e2ee/) and checked by `npm run e2ee:verify` before every install:

1. **X3DH** with separate Ed25519 and X25519 device keys: 4-DH when the responder still has a one-time prekey, 3-DH otherwise.
2. **The Double Ratchet** with XChaCha20-Poly1305, HKDF-SHA256 and HMAC-SHA256: forward secrecy per message and recovery after compromise at the next DH step. Up to three sessions per peer device, routed by session id, with rate-limited recovery.
3. **Bound associated data**: each message key binds the chat, the sending device and both identity keys, and the AEAD covers the header and handshake.
4. **TOFU per chat + safety numbers**: one peer identity is pinned per chat; any other identity blocks the chat until the user re-verifies the 60-digit safety number.

Both clients share one caller-side implementation of the library's flows in [`brnr-contracts/src/e2ee/`](brnr-contracts/src/e2ee/). The server accepts only protocol-v2 clients and only canonical E2EE bodies; there is no plaintext path.

**What this does *not* claim:** neither BRNR nor `@brnr/e2ee` has had an independent security audit (scope: [`docs/external-security-audit-scope.md`](docs/external-security-audit-scope.md)). Without comparing safety numbers, a first-contact MITM is possible. The server sees metadata (who is in which chat, timing, size buckets). Details in [SECURITY.md](SECURITY.md).

---

## Architecture

```mermaid
flowchart TD
    subgraph Mobile["brnr-mobile (Expo / React Native)"]
        MUI[Chat UI]
        MWS[Socket.IO client]
        MREST[REST client]
        MUI --> MWS
        MUI --> MREST
    end

    subgraph Web["brnr-web (React / Vite PWA)"]
        WUI[Chat UI]
        WWS[Socket.IO client]
        WREST[REST client]
        WUI --> WWS
        WUI --> WREST
    end

    subgraph Crypto["@brnr/e2ee (vendored, signed)"]
        E2EE[X3DH + Double Ratchet\nXChaCha20-Poly1305 · HKDF-SHA256]
    end

    subgraph Contracts["@brnr/contracts"]
        Types[Shared types\nEvent names · DTOs · Routes]
    end

    subgraph API["brnr-api (NestJS)"]
        Auth[Auth REST\n/v1/auth]
        Devices[Devices REST\n/v1/devices]
        Chats[Chats REST\n/v1/chats]
        ChatGW[Chat Gateway\nSocket.IO /chat]
        Health[Health\n/v1/health]
        Push[Push service\nFCM / APNs]
    end

    subgraph Infra["Infrastructure"]
        Redis[(Redis 7\nAll state · auto-TTL)]
        Tunnel[Cloudflare Tunnel\nhttps://brnr-api.ashwinsathian.com]
    end

    MUI --> E2EE
    WUI --> E2EE
    MREST -->|HTTPS| Tunnel
    MWS -->|WSS| Tunnel
    WREST -->|HTTPS| Tunnel
    WWS -->|WSS| Tunnel
    Tunnel --> Auth & Devices & Chats & ChatGW & Health
    Auth & Devices & Chats & ChatGW --> Redis
    ChatGW --> Push
    Contracts -.->|imported by| Mobile
    Contracts -.->|imported by| Web
    Contracts -.->|imported by| API
    Crypto -.->|imported by| Mobile
    Crypto -.->|imported by| Web
```

### Key invariants

- **Redis-only persistence**: no relational database; all keys carry explicit TTLs.
- **Zero PII**: no email, phone, or real identity ever collected or stored.
- **Server-blind E2EE**: after the X3DH handshake, the server stores ciphertext only.
- **Max 2 participants per chat**: simplifies E2EE audit surface.

---

## Quick start (Docker)

```bash
# from a checkout of the private repository
docker compose up          # starts Redis + API with hot reload on :3000
```

Then start a client. For mobile:

```bash
cd brnr-mobile
npx expo start
```

or for web:

```bash
cd brnr-web
npm run dev          # Vite dev server on :5173
```

See [DEVELOPMENT.md](DEVELOPMENT.md) for physical-device setup and Cloudflare Tunnel instructions.

---

## Manual setup

### Prerequisites

- **Node.js** 24.19.0 (`.nvmrc`) + npm 11
- **Redis** 7+ (local or via Docker)
- **Expo Go** or a development build for the mobile app

```bash
npm run e2ee:verify && npm ci --ignore-scripts && npm run build:contracts && npx husky
cp brnr-api/.env.example brnr-api/.env  # edit secrets
npm -w brnr-api run start:dev           # API on :3000
cd brnr-mobile && npx expo start        # Expo dev server
# or
cd brnr-web && npm run dev              # Vite dev server on :5173
```

---

## Packages

| Package | Description |
|---|---|
| [`brnr-contracts`](brnr-contracts/) | Shared TypeScript types, DTOs, event names, route constants; source of truth |
| [`vendor/brnr-e2ee`](vendor/brnr-e2ee/) | Signed `@brnr/e2ee` release (X3DH, Double Ratchet, sessions, safety numbers); verified by `scripts/e2ee-verify.mjs` |
| [`brnr-api`](brnr-api/) | NestJS 11 backend: REST auth/devices, Socket.IO chat gateway, Redis |
| [`brnr-mobile`](brnr-mobile/) | Expo SDK 54 / React Native 0.81: iOS + Android |
| [`brnr-web`](brnr-web/) | React 19 / Vite PWA: browser client |

---

## CI / Verification

```bash
npx turbo run build lint typecheck test
```

Checks run locally: build, lint, typecheck, and test across all four workspaces (contracts, api, mobile, web). GitHub Actions is manual-only (`workflow_dispatch`).

`npm run check:all` is the full local gate: `e2ee:verify`, the verifier tests, contracts, api, mobile, web and the licence audit.

---

## Privacy principles

These are enforced in code, not just policy:

- **Never log message content.** Pino redacts `body`, `message`, `content`, `ciphertext`.
- **Never log tokens.** Access tokens, refresh tokens, push credentials: never written to logs.
- **Server cannot read messages.** E2EE kicks in after the X3DH handshake; only ciphertext reaches Redis.
- **Decrypted text lives in memory only.** Never persisted to disk, `AsyncStorage` (mobile), or `localStorage`/IndexedDB (web).
- **Anonymous by default.** Every user is a randomly generated UUID.

---

## Links

- [DEVELOPMENT.md](DEVELOPMENT.md): local setup, Docker, physical devices
- [SECURITY.md](SECURITY.md): responsible disclosure + E2EE internals + threat model
- [CONTRIBUTING.md](CONTRIBUTING.md): development workflow and checks
- [brnr-api/README.md](brnr-api/README.md): API reference, env vars, self-hosting
- [brnr-mobile/README.md](brnr-mobile/README.md): mobile setup, builds
- [brnr-web/README.md](brnr-web/README.md): web client setup, builds
- [brnr-contracts/README.md](brnr-contracts/README.md): contracts reference

---

## Licence

Proprietary. Copyright (c) 2026 Ashwin Sathian. All rights reserved. See [LICENSE](LICENSE).

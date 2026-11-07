# BRNR

[![TypeScript](https://img.shields.io/badge/TypeScript-6.0-3178C6?logo=typescript&logoColor=white)](tsconfig.json)

**Burner chats. No accounts. No history.**

BRNR is an end-to-end encrypted ephemeral messaging app. Chats are identified by a 12-character code: share the code, start talking, messages expire in 24 hours. There are no user accounts, no message history, and no server-side ability to read your messages.

---

## Protocol

BRNR encrypts with [`brnr-e2ee`](https://github.com/AshwinSathian/brnr-e2ee) 1.1.0, an open-source (MIT) library installed from npm. The version is pinned exactly, the lockfile pins its hash, and `npm audit signatures` checks its provenance attestation:

1. **X3DH** with separate Ed25519 and X25519 device keys: 4-DH when the responder still has a one-time prekey, 3-DH otherwise.
2. **The Double Ratchet** with XChaCha20-Poly1305, HKDF-SHA256 and HMAC-SHA256: forward secrecy per message and recovery after compromise at the next DH step. Up to three sessions per peer device, routed by session id, with rate-limited recovery.
3. **Bound associated data**: each message key binds the chat, the sending device and both identity keys, and the AEAD covers the header and handshake.
4. **TOFU per chat + safety numbers**: one peer identity is pinned per chat; any other identity ends the chat for that browser. Users can compare a 60-digit safety number to detect a first-contact substitution.

Both clients share one caller-side implementation of the library's flows in [`brnr-contracts/src/e2ee/`](brnr-contracts/src/e2ee/). The server accepts only protocol-v2 clients and only canonical E2EE bodies; there is no plaintext path.

**What this does *not* claim:** neither BRNR nor `brnr-e2ee` has had an independent security audit (scope: [`docs/external-security-audit-scope.md`](docs/external-security-audit-scope.md)). Without comparing safety numbers, a first-contact MITM is possible. The server sees metadata (who is in which chat, timing, size buckets). Details in [SECURITY.md](SECURITY.md).

---

## Architecture

```mermaid
flowchart TD
    subgraph Mobile["brnr-mobile (Expo / React Native, paused)"]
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

    subgraph Crypto["brnr-e2ee (npm, provenance)"]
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
    end

    subgraph Infra["Infrastructure"]
        Redis[(BRNR Redis 127.0.0.1:6380\nAll state · TTLs · no persistence)]
        Tunnel[Cloudflare Tunnel\nbrnr.ashwinsathian.com · brnr-api.ashwinsathian.com]
    end

    MUI --> E2EE
    WUI --> E2EE
    MREST -->|HTTPS| Tunnel
    MWS -->|WSS| Tunnel
    WREST -->|HTTPS| Tunnel
    WWS -->|WSS| Tunnel
    Tunnel --> Auth & Devices & Chats & ChatGW & Health
    Auth & Devices & Chats & ChatGW --> Redis
    Contracts -.->|imported by| Mobile
    Contracts -.->|imported by| Web
    Contracts -.->|imported by| API
    Crypto -.->|imported by| Mobile
    Crypto -.->|imported by| Web
```

### Key invariants

- **Redis-only state**: no relational database, all keys carry explicit TTLs, and BRNR's Redis writes nothing to disk.
- **Zero PII**: no email, phone, or real identity ever collected or stored.
- **Server-blind E2EE**: after the X3DH handshake, the server stores ciphertext only.
- **Max 2 participants per chat**: simplifies E2EE audit surface.

---

## Quick start (Docker)

```bash
# from a checkout of the private repository
docker compose up          # starts Redis + API with hot reload on :3000
```

On the production machine, :3000 is the live API: change the compose port mapping first (DEVELOPMENT.md). Then start the web client:

```bash
cd brnr-web
npm run dev          # Vite dev server on :5173
```

`brnr-mobile` is paused and no longer compiles. See [DEVELOPMENT.md](DEVELOPMENT.md) for the local test stack and the production layout.

---

## Manual setup

### Prerequisites

- **Node.js** 24.19.0 (`.nvmrc`) + npm 11
- **Redis** 7+ (local or via Docker)

```bash
npm ci --ignore-scripts && npm audit signatures && npm run build:contracts && npx husky
cp brnr-api/.env.example brnr-api/.env  # edit secrets
PORT=3300 npm -w brnr-api run start:dev # dev API (builds into dist-dev); :3000 is production here
cd brnr-web && npm run dev              # Vite dev server on :5173
```

---

## Packages

| Package | Description |
|---|---|
| [`brnr-contracts`](brnr-contracts/) | Shared TypeScript types, DTOs, event names, route constants; source of truth |
| [`brnr-api`](brnr-api/) | NestJS 12 backend: REST auth/devices/chats, Socket.IO chat gateway, Redis |
| [`brnr-mobile`](brnr-mobile/) | Expo SDK 54 / React Native 0.81: iOS + Android (paused) |
| [`brnr-web`](brnr-web/) | React 19 / Vite 8 PWA: browser client, live at https://brnr.ashwinsathian.com |

---

## CI / Verification

```bash
npm run check:all
```

`check:all` is the full local gate: `npm audit signatures`, the script tests, `scripts/web-tells.sh`, contracts build plus API lint/test/typecheck, web typecheck/lint/test, the licence audit and `npm run gates:web` (bundle budget, Lighthouse and the mocked Playwright suite with its axe sweep). The pre-push hook runs it. Mobile is not checked.

Don't run `npx turbo run build` or either workspace's `build` script to check your work: those build a release and switch the live `dist` to it. GitHub Actions is manual-only (`workflow_dispatch`) and runs the same checks except the script tests, web tells and licence audit.

---

## Privacy principles

These are enforced in code, not just policy:

- **Never log message content.** Pino redacts `body`, `message`, `content`, `ciphertext`.
- **Never log tokens or chat codes.** Access and refresh tokens are never written to logs; chat codes are replaced with a per-process hash.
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

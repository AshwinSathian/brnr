# BRNR

[![CI](https://github.com/AshwinSathian/brnr/actions/workflows/ci.yml/badge.svg)](https://github.com/AshwinSathian/brnr/actions/workflows/ci.yml)
[![License: AGPL-3.0](https://img.shields.io/badge/License-AGPL%20v3-blue.svg)](LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178C6?logo=typescript&logoColor=white)](tsconfig.json)

**Burner chats. No accounts. No history.**

BRNR is an end-to-end encrypted ephemeral messaging app. Chats are identified by a 12-character code — share the code, start talking, messages expire in 24 hours. There are no user accounts, no message history, and no server-side ability to read your messages.

---

## Protocol

BRNR's E2EE is implemented once, in [`@brnr/crypto`](brnr-crypto/), and shared unmodified by both clients:

1. **X3DH-style handshake.** Session setup runs a 3-DH exchange over each side's identity key, ephemeral key, and signed prekey — upgraded to 4-DH whenever the responder still has a one-time prekey available (falling back to 3-DH, never blocking, once the pool is exhausted). The resulting DH outputs are combined into a session seed via HKDF-SHA256, per [RFC 5869](https://www.rfc-editor.org/rfc/rfc5869).
2. **Double Ratchet for ongoing messages.** Each message advances a symmetric-key chain (KDF chain), and every time the conversation turns (a reply is sent), a fresh Diffie-Hellman ratchet step mixes in new randomness. This gives **forward secrecy** (a compromised message key doesn't expose past messages) and **post-compromise recovery** (a compromised session key doesn't stay compromised once a fresh DH ratchet occurs).
3. **Authenticated encryption.** Each message key is bound to associated data (chat id, suite, sender identity, message id) via a further HKDF derivation before being used with `nacl.secretbox` (XSalsa20-Poly1305), so ciphertexts can't be replayed into a different chat or re-attributed to a different sender.
4. **TOFU device pinning + safety numbers.** Device identity keys are pinned on first contact per chat; a later key change blocks sending until the user re-verifies. Both clients derive an identical 12-group safety number (PBKDF2-HMAC-SHA256 over the two identity keys) for out-of-band verification.

See [`brnr-crypto/src/`](brnr-crypto/src/) for the implementation and [`brnr-crypto/README.md`](brnr-crypto/README.md) for exports.

**What this does *not* claim:** BRNR has not undergone an independent third-party security audit (scope is drafted in [`docs/external-security-audit-scope.md`](docs/external-security-audit-scope.md) but no audit has been commissioned). Without out-of-band safety-number verification, a first-contact MITM is theoretically possible — TOFU pinning stops silent key swaps *after* the first pin, not before it. The server never sees plaintext, but it does see chat metadata (participant/device ids, timing, approximate message size bucket). Full details, including what's explicitly in and out of scope, live in [SECURITY.md](SECURITY.md).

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

    subgraph Crypto["@brnr/crypto"]
        E2EE[X3DH handshake + Double Ratchet\nHKDF-SHA256 · secretbox AEAD]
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
    Contracts -.->|imported by| Crypto
    Crypto -.->|imported by| Mobile
    Crypto -.->|imported by| Web
```

### Key invariants

- **Redis-only persistence** — no relational database; all keys carry explicit TTLs.
- **Zero PII** — no email, phone, or real identity ever collected or stored.
- **Server-blind E2EE** — after the X3DH handshake, the server stores ciphertext only.
- **Max 2 participants per chat** — simplifies E2EE audit surface.
- **AGPLv3** — modifications to server-side code must remain open.

---

## Quick start (Docker)

```bash
git clone https://github.com/AshwinSathian/brnr.git
cd brnr
docker compose up          # starts Redis + API with hot reload on :3000
```

Then start a client — mobile:

```bash
cd brnr-mobile
npx expo start
```

or web:

```bash
cd brnr-web
npm run dev          # Vite dev server on :5173
```

See [DEVELOPMENT.md](DEVELOPMENT.md) for physical-device setup and Cloudflare Tunnel instructions.

---

## Manual setup

### Prerequisites

- **Node.js** v20 LTS + npm 10+
- **Redis** 7+ (local or via Docker)
- **Expo Go** or a development build for the mobile app

```bash
npm install                              # installs all workspaces, builds contracts + crypto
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
| [`brnr-contracts`](brnr-contracts/) | Shared TypeScript types, DTOs, event names, route constants — source of truth |
| [`brnr-crypto`](brnr-crypto/) | Shared E2EE implementation (X3DH handshake + Double Ratchet, KDF, padding, safety numbers) — consumed by web and mobile, no platform code |
| [`brnr-api`](brnr-api/) | NestJS 11 backend — REST auth/devices, Socket.IO chat gateway, Redis |
| [`brnr-mobile`](brnr-mobile/) | Expo SDK 54 / React Native 0.81 — iOS + Android |
| [`brnr-web`](brnr-web/) | React 19 / Vite PWA — browser client |

---

## CI / Verification

```bash
npx turbo run build lint typecheck test
```

This is exactly what GitHub Actions runs on every push to `main` and on all pull requests — build, lint, typecheck, and test across all five workspaces (contracts, crypto, api, mobile, web).

`npm run verify` runs a narrower, pre-`brnr-web` subset (contracts, crypto, api, mobile) and remains useful for a quick local check, but the `turbo` command above is the one that mirrors CI.

---

## Privacy principles

These are enforced in code, not just policy:

- **Never log message content.** Pino redacts `body`, `message`, `content`, `ciphertext`.
- **Never log tokens.** Access tokens, refresh tokens, push credentials — never written to logs.
- **Server cannot read messages.** E2EE kicks in after the X3DH handshake; only ciphertext reaches Redis.
- **Decrypted text lives in memory only.** Never persisted to disk, `AsyncStorage` (mobile), or `localStorage`/IndexedDB (web).
- **Anonymous by default.** Every user is a randomly generated UUID.

---

## Links

- [DEVELOPMENT.md](DEVELOPMENT.md) — local setup, Docker, physical devices
- [SECURITY.md](SECURITY.md) — responsible disclosure + E2EE internals + threat model
- [CONTRIBUTING.md](CONTRIBUTING.md) — how to contribute
- [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) — community standards
- [brnr-crypto/README.md](brnr-crypto/README.md) — shared E2EE implementation reference
- [brnr-api/README.md](brnr-api/README.md) — API reference, env vars, self-hosting
- [brnr-mobile/README.md](brnr-mobile/README.md) — mobile setup, builds
- [brnr-web/README.md](brnr-web/README.md) — web client setup, builds
- [brnr-contracts/README.md](brnr-contracts/README.md) — contracts reference

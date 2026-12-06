# BRNR

[![TypeScript](https://img.shields.io/badge/TypeScript-6.0-3178C6?logo=typescript&logoColor=white)](tsconfig.json)

**Burner chats. No accounts. Every chat ends within 24 hours.**

BRNR is an end-to-end encrypted ephemeral messaging app. Each chat has a 12-character code and an invite link: share the link, start talking. Messages burn on their timer, and every chat ends within 24 hours. There are no user accounts, and the server stores only end-to-end encrypted messages it can't read. It also makes one-time links: request links (someone sends you a secret), notes (read once) and contact links (people can knock to start a chat with you). Cloudflare, which runs the server, keeps a 30-day recovery history of that storage, so deleted messages can stay there, still encrypted, for up to 30 days ([privacy policy](docs/privacy-policy.md)).

---

## Protocol

BRNR encrypts with [`brnr-e2ee`](https://github.com/AshwinSathian/brnr-e2ee) 2.0.0 (E2EE protocol 3), an open-source (MIT) library installed from npm. The version is pinned exactly, the lockfile pins its hash, and `npm audit signatures` checks its provenance attestation:

1. **A hybrid post-quantum handshake** (suite `x25519-mlkem1024-chacha20poly1305-sha256-v3`): three X25519 exchanges and one ML-KEM-1024 encapsulation feed the session key, so a recorded chat stays secret unless both X25519 and ML-KEM-1024 are broken.
2. **Invites instead of signatures.** The creator's link carries an invite in its fragment (`/c#<code>.<ttl>.<commitment>.<psk>`), which browsers never send to the server. The commitment authenticates the creator's published key bundle, and the `psk` authenticates the joiner. The joiner checks the bundle against the commitment before it claims a seat.
3. **One session per chat.** Only the joiner founds it; the creator accepts it once and deletes its prekey. Nothing re-founds a lost session: the chat ends on that device.
4. **The Double Ratchet** with ChaCha20-Poly1305: forward secrecy per message, and recovery after a classical compromise at the next DH step. Each message's associated data names the chat and both devices.
5. **Safety numbers** (60 digits, and a QR to scan) computed from the session. Comparing them is the check against someone who got hold of the invite.

The web client and the server share one caller-side implementation of the library's flows in [`brnr-contracts/src/e2ee/`](brnr-contracts/src/e2ee/). The server accepts only protocol-3 clients and only canonical E2EE bodies of at most 16,384 bytes; there is no plaintext path. `brnr-mobile` is still on `brnr-e2ee` 1.1.0 and can't talk to protocol 3.

**What this does *not* claim:** neither BRNR nor `brnr-e2ee` has had an independent security audit (scope: [`docs/external-security-audit-scope.md`](docs/external-security-audit-scope.md)). Whoever serves the web app can read the invite in the link. Anyone holding the invite can join as the contact; only comparing safety numbers detects that. The server sees metadata (who is in which chat, timing, size buckets, presence, typing, read receipts and which messages are view once). Details and accepted limits in [SECURITY.md](SECURITY.md).

---

## Architecture

```mermaid
flowchart TD
    subgraph Web["brnr-web Worker: chat.brnr.ashwinsathian.com"]
        WUI[React / Vite PWA\nstatic assets]
        WS[Small script\n/v1/* and /__brnr/status only]
    end

    subgraph Backend["brnr-worker"]
        API[Worker\nREST /v1 · socket /v1/rooms/<roomRef>/ws]
        Room[(ChatRoom Durable Object\none per chat, SQLite)]
        Quota[(Quota)]
        Inbox[(ReportInbox\nsealed reports)]
    end

    subgraph Crypto["brnr-e2ee 2.0 (npm, provenance)"]
        E2EE[X25519 + ML-KEM-1024 handshake\nDouble Ratchet · ChaCha20-Poly1305]
    end

    subgraph Contracts["@brnr/contracts"]
        Types[Shared types\nEvent names · frames · limits]
    end

    WUI --> E2EE
    WUI -->|same origin| WS
    WS -->|service binding| API
    API --> Room & Quota & Inbox
    Admin[brnr-api.ashwinsathian.com\nhealth · report admin] --> API
    Contracts -.->|imported by| Web
    Contracts -.->|imported by| Backend
```

### Key invariants

- **Blind storage**: a chat's Durable Object stores ciphertext, public keys, hashes and timing only; the chat code never reaches storage (`docs/plans/cf-backend`, Decisions).
- **Zero PII**: no email, phone, or real identity ever collected or stored.
- **Server-blind E2EE**: the server relays and stores ciphertext only, and never sees the invite.
- **Max 2 participants per chat**: simplifies E2EE audit surface.

---

## Quick start

```bash
npm ci --ignore-scripts && npm audit signatures && npm run build:contracts && npx husky
npm -w brnr-worker run dev -- --var ALLOWED_ORIGINS:http://localhost:5173   # backend on :8792
npm -w brnr-web run dev                                                      # Vite on :5173, proxies /v1 to it
```

Requires Node.js 24.19.0 (`.nvmrc`) and npm 11. Wrangler runs through `npx` at a pinned version; it is not a dependency. `brnr-mobile` is paused and no longer compiles. See [DEVELOPMENT.md](DEVELOPMENT.md) for the local test stack.

---

## Packages

| Package | Description |
|---|---|
| [`brnr-contracts`](brnr-contracts/) | Shared TypeScript types, event names, socket frames, limits and the e2ee caller flows |
| [`brnr-worker`](brnr-worker/) | Cloudflare Worker backend: REST `/v1`, one `ChatRoom` Durable Object per chat with hibernatable WebSockets |
| [`brnr-mobile`](brnr-mobile/) | Expo SDK 54 / React Native 0.81: iOS + Android (paused) |
| [`brnr-web`](brnr-web/) | React 19 / Vite 8 PWA: browser client, live at https://chat.brnr.ashwinsathian.com |
| [`brnr-mcp`](brnr-mcp/) | MCP server: lets a coding agent request or send a secret through BRNR request links and notes, without the value entering the model's context |

---

## CI / Verification

```bash
npm run check:all
```

`check:all` is the full local gate: `npm audit signatures`, an `npm audit` of the production dependencies of brnr-web, brnr-worker, brnr-site and brnr-contracts (fails on high or critical), the 1.x name guard (`scripts/e2ee-1x-guard.sh`), the script tests, `scripts/web-tells.sh`, contracts build plus brnr-worker's guards, typecheck and tests (under `wrangler dev --local`), web typecheck/lint/test, the licence audit and `npm run gates:web` (bundle budget, Lighthouse and the mocked Playwright suite with its axe sweep). The pre-push hook runs it. Mobile is not checked: it is still on `brnr-e2ee` 1.1.0 and must move to protocol 3 before it ships again.

Don't run `npx turbo run build` or brnr-web's `build` script to check your work: it builds a release and switches the live `dist` to it. GitHub Actions is manual-only (`workflow_dispatch`) and runs the same checks except the 1.x guard, the script tests, web tells and licence audit.

---

## Privacy principles

These are enforced in code, not just policy:

- **BRNR's Workers don't log.** brnr-worker doesn't write logs, and Workers observability is off on every BRNR Worker. Cloudflare's network still sees each connection, and BRNR doesn't control what it records.
- **Chat codes stay out of URLs and storage.** The code travels in POST bodies and the socket's hello frame; a room is named by a hash of it.
- **Server cannot read messages.** Every message is end-to-end encrypted; only ciphertext reaches Durable Object storage.
- **Decrypted text lives in memory only.** Never persisted to disk, `AsyncStorage` (mobile), or `localStorage`/IndexedDB (web).
- **No accounts.** BRNR never asks for an email or phone number. Each seat in a chat gets a random id. The server sees your IP address, uses it only to count requests for rate limits, and never saves it.

---

## Links

- [DEVELOPMENT.md](DEVELOPMENT.md): local setup and the local test stack
- [SECURITY.md](SECURITY.md): responsible disclosure + E2EE internals + threat model
- [CONTRIBUTING.md](CONTRIBUTING.md): development workflow and checks
- [MAINTENANCE.md](MAINTENANCE.md): deploys, rollback and owner runbook
- [brnr-mobile/README.md](brnr-mobile/README.md): mobile setup, builds
- [brnr-web/README.md](brnr-web/README.md): web client setup, builds
- [brnr-contracts/README.md](brnr-contracts/README.md): contracts reference

---

## Licence

Copyright (c) 2026 Ashwin Sathian. BRNR is free software under the GNU Affero General Public
License v3.0 only ([LICENSE](LICENSE)): if you run a modified copy as a service, you must offer
its users the source. [`brnr-e2ee`](https://github.com/AshwinSathian/brnr-e2ee), the crypto
library it uses, is MIT.

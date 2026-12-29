# BRNR Web

React 19 / Vite PWA — browser client for BRNR. Same product as
[`brnr-mobile`](../brnr-mobile/), different platform. Web is on `brnr-e2ee` 2.0 (protocol 3);
mobile stays on 1.1.0 until its own migration, and the API refuses its hellos until then.

## What this app does

- **Create or join a burner chat** by entering a 12-character chat code — random or
  user-chosen
- **Real-time encrypted messaging** over a WebSocket to the chat's room in `brnr-worker`
- **End-to-end encryption** via a hybrid PQXDH handshake (X25519 and ML-KEM-1024) feeding a
  Double Ratchet ([`brnr-e2ee`](https://github.com/AshwinSathian/brnr-e2ee) 2.0, from npm with
  provenance) — the server cannot read your messages. The invite that authenticates both sides
  travels in the link's fragment, which the server never receives
- **Installable PWA** — offline fallback page, update-available prompt, precached
  static assets (Workbox via `vite-plugin-pwa`)
- **Ephemeral by design** — messages expire within 24 hours; panic wipe ends the chat for
  both participants and deletes its messages from the server, though Cloudflare's 30-day
  recovery history of that storage still holds them, encrypted

Privacy guardrails:

- Each chat has its own device identity, prekey and Double Ratchet session, kept in that
  chat's IndexedDB database (`brnr-chat:<dbId>`) so a chat survives a browser restart. The
  database is deleted when the chat is forgotten, or by the sweep once its end has passed.
- Decrypted plaintext is cached only in in-memory session state for rendering; it is
  never written to `localStorage` or IndexedDB.
- No user accounts, email, or phone numbers.

---

## Prerequisites

- **Node.js** 24.19.0 (see the root `.nvmrc`)
- **npm** (workspace-aware)
- A running `brnr-worker` (see API configuration)

---

## Install

From the repo root:

```bash
npm install
```

---

## Run

```bash
npm -w brnr-web run dev
```

Vite dev server on `http://localhost:5173`, proxying `/v1` and `/__brnr` to `brnr-worker` on
`http://localhost:8792` (see `vite.config.ts`).

---

## API configuration

The app needs no API settings: it calls `/v1` and opens its room socket on its own origin.

In dev, Vite proxies `/v1` (including the socket) and `/__brnr` to `brnr-worker` on
`localhost:8792`. Start the Worker with the dev server's origin allowed:

```bash
npm -w brnr-worker run dev -- --var ALLOWED_ORIGINS:http://localhost:5173
```

---

## Build & preview

```bash
npm -w brnr-web run build     # tsc --noEmit && vite build -> dist/
npm -w brnr-web run preview   # serve the production build locally on :4174
```

---

## Testing

```bash
npm -w brnr-web run test       # vitest — unit tests (crypto, state)
npx playwright test            # Playwright e2e — onboarding, routing, settings,
                                # chat page, accessibility (run from brnr-web/)
```

The e2e suite (`tests/e2e/`) drives a production preview build on `:4174` (Chromium,
WebKit, and mobile viewport projects — see `playwright.config.ts`) and is intentionally
excluded from vitest's collection glob.

---

## Deployment

Deployed as the `brnr-web` Worker's static assets (`wrangler.jsonc`, headers in
`public/_headers`):

```bash
npm -w brnr-web run deploy     # check:all, build, upload, live check, back if that fails
```

MAINTENANCE.md has the release order.

---

## Links

- [`../README.md`](../README.md) — architecture, protocol overview
- [`../brnr-worker/src/`](../brnr-worker/src/) — the API and the room (REST and WebSocket)
- [`../SECURITY.md`](../SECURITY.md) — threat model, responsible disclosure

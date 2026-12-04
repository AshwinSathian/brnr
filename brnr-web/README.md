# BRNR Web

React 19 / Vite PWA — browser client for BRNR. Same product as
[`brnr-mobile`](../brnr-mobile/), different platform. Web is on `brnr-e2ee` 2.0 (protocol 3);
mobile stays on 1.1.0 until its own migration, and the API refuses its hellos until then.

## What this app does

- **Create or join a burner chat** by entering a 12-character chat code — random or
  user-chosen
- **Real-time encrypted messaging** over Socket.IO
- **End-to-end encryption** via a hybrid PQXDH handshake (X25519 and ML-KEM-1024) feeding a
  Double Ratchet ([`brnr-e2ee`](https://github.com/AshwinSathian/brnr-e2ee) 2.0, from npm with
  provenance) — the server cannot read your messages. The invite that authenticates both sides
  travels in the link's fragment, which the server never receives
- **Installable PWA** — offline fallback page, update-available prompt, precached
  static assets (Workbox via `vite-plugin-pwa`)
- **Ephemeral by design** — messages expire after 24 hours; panic-wipe clears
  everything instantly for both participants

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
- A running [BRNR API](../brnr-api/README.md) instance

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

Vite dev server on `http://localhost:5173`, proxying `/v1` and Socket.IO traffic to
`http://localhost:3000` (see `vite.config.ts`) — so a locally running `brnr-api` is
reachable without any extra config.

---

## API configuration

Copy the example env file and point it at your API instance:

```bash
cp .env.example .env
```

```bash
VITE_API_BASE_URL=https://brnr-api.ashwinsathian.com
VITE_WS_BASE_URL=https://brnr-api.ashwinsathian.com
```

In dev mode these are unused for `/v1` and Socket.IO traffic (the Vite proxy handles
it); they matter for production builds where there's no dev-server proxy.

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

Deployed as static assets to Cloudflare Pages (`wrangler.toml`):

```bash
npm -w brnr-web run build
wrangler pages deploy dist --project-name=brnr-web
```

`VITE_API_BASE_URL` / `VITE_WS_BASE_URL` are set via the Cloudflare Pages environment
variable dashboard for production builds. `ecosystem.config.cjs` is an alternative PM2
config for self-hosting the built `dist/` output directly (matching how `brnr-api` is
self-hosted — see [`brnr-api/README.md`](../brnr-api/README.md#self-hosting-local-machine--internet)).

---

## Links

- [`../README.md`](../README.md) — architecture, protocol overview
- [`../brnr-api/README.md`](../brnr-api/README.md) — REST/WebSocket reference
- [`../SECURITY.md`](../SECURITY.md) — threat model, responsible disclosure

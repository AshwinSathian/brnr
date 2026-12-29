# Changelog

All notable changes to BRNR are documented here.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).

---

## [Unreleased]

### Changed
- **Deploys check themselves.** `npm -w brnr-web|brnr-worker|brnr-site run deploy` runs the whole
  gate first, compares production with the build after, and puts the version before back if that
  fails (`scripts/deploy.sh`). CI runs on every pull request.
- **BRNR is open source again**, under the AGPL-3.0 (`AGPL-3.0-only` in every `package.json`),
  with its full history. Settings links to the exact commit each release was built from, and the
  brand site's footer, security page and llms.txt link the repository. Contributions are accepted
  under the same licence with a DCO sign-off. Production dependencies stay free of copyleft
  licences (`scripts/license-audit.mjs`).

### Changed
- **Web type.** brnr-web now sets headings and the wordmark in Bricolage Grotesque and UI text
  in Figtree, with JetBrains Mono kept for codes and safety digits. All three are self-hosted
  variable fonts (Latin), replacing Plus Jakarta Sans; the display and body files are preloaded.
  Countdown and timestamp text uses tabular figures. The precache budget is now 800 KiB.

### Removed
- **Error tracking.** brnr-api no longer includes `@sentry/node`, and the self-hosted
  GlitchTip services are gone from `docker-compose.yml`. `GLITCHTIP_DSN` is ignored.

### Security
- **E2EE protocol v2: BRNR now encrypts with `@brnr/e2ee` 1.0.0** (X3DH, Double Ratchet,
  Sesame-style sessions; XChaCha20-Poly1305). Single cutover: v1 clients are refused with an
  "update the app" message, and `@brnr/crypto` and TweetNaCl are gone. The library is vendored
  as an owner-signed tarball and verified (`npm run e2ee:verify`) before every install.
  Neither BRNR nor the library has had an independent audit.
- **E2EE only.** The server accepts only canonical v2 message bodies (at most 12,288 bytes,
  AD bound to the chat and sender); clients never send or show plaintext, so nothing can be
  sent before the peer has joined and its keys are pinned.
- **TOFU per chat.** One peer identity is pinned per chat; any other identity blocks the chat
  until the safety number is re-verified (now on mobile too, which previously only warned).
  Safety numbers are now the library's 60-digit fingerprint. **The cutover resets all pins:
  compare safety numbers again.**
- Signed prekeys rotate every 7 days (kept 48 h after retirement); one-time prekeys use counter
  ids, expire 72 h after upload, and the server never pools an id twice.
- Web keeps sessions in IndexedDB (one transaction per write, cross-tab locks) and deletes
  them on wipe, block, roster departure and at startup for closed chats. Mobile keeps them in
  encrypted two-slot files with crash-safe OTP deletion, device-only keychain items and backup
  exclusion; it installs a WebCrypto polyfill before the library loads. New mobile
  `runtimeVersion` 2.0.0 (binary release).
- Accepted deviation: skipped message keys expire by time (30 days or 2,000 keys), not by
  event (Double Ratchet §8.7).

### Changed
- Node 24.19.0 everywhere (`.nvmrc`, engines, Docker `node:24-bookworm-slim`).

### Changed
- **BRNR is now proprietary.** `LICENSE` is "All rights reserved", every `package.json` is
  `"license": "UNLICENSED"` and `"private": true`, and the app no longer claims to be open
  source. Commits published before this change remain available under AGPL-3.0; later work is
  not. The security contact is published at `/.well-known/security.txt`. GitHub Actions is
  manual-only and Dependabot is off; all checks run locally.

### Removed
- **Random Chat has been removed.** BRNR is now focused exclusively on ephemeral, secure
  two-party chat, with small-group support planned. This closes the highest-liability
  code path in the app (anonymous stranger pairing with no moderation) — the matchmaking
  gateway/service/queue on the API, the Matchmaking screen/hooks/WS client on mobile and
  web, and all associated preferences, metrics, and Redis key families are deleted
  outright. An `archive/random-chat-v1` git tag preserves the pre-removal state for
  historical reference.

### Added
- Report and Block (T&S Phase 1 / E1): real report/block flow replacing the
  category-only `ReportConcern` stub. Report is a Signal-style voluntary
  client-side disclosure — `POST /chats/:chatId/reports` accepts a
  founder-reviewable bundle (up to 20 already-decrypted messages within a
  10-minute window, category, optional note) that the reporting device
  assembles and previews before sending; bundles are AES-256-GCM encrypted
  at rest (BRNR's first server-held plaintext) and auto-purge after 30 days.
  Block has no persistent identity to target, so it freezes the chat code
  instead: `POST /chats/:chatId/block` marks the rendezvous frozen for the
  remainder of its own TTL (new `CHAT_FROZEN` WS error code, enforced in
  `ChatGateway`), force-disconnects the room, and every client also keeps a
  local, never-synced `sha256(chatId)` block-list so a re-shared code can
  never be rejoined from that device. Shipped mobile + web.
- Ephemeral image sharing (T3-A): pick from library or camera, client-side nacl.secretbox
  encryption, upload to `POST /v1/media`; decryption key embedded in E2EE envelope; image
  renders inline in the chat bubble; server stores blob in Redis with chat TTL, hourly audit
  cron logs active blob count
- Voice messages (T3-B): hold-to-record button (expo-av), AAC encoding, same
  nacl.secretbox encryption pipeline as images; inline audio player with progress bar
  and pause/play control in the chat bubble
- i18n localization foundation (T3-F): i18next with synchronous bundled-resource init;
  all ~150 user-facing strings extracted to `src/locales/en.json`; `Copy` object backed
  by getters — zero callsite changes
- Swagger/OpenAPI documentation (T3-D): `@nestjs/swagger` CLI plugin with
  `introspectComments: true`; full `@ApiProperty` annotations on all DTOs;
  `@ApiResponse` types on all controller endpoints
- Storybook React Native v8 (T3-E): 9 component stories with `ThemeDecorator`;
  on-device controls, backgrounds, actions addons
- Burn-after-reading messages: sender toggles fire icon in composer; recipient's open
  triggers `chat:message_burn` WS event; server deletes from Redis and broadcasts tombstone;
  sender sees "Opened and burned" placeholder (T3-C)
- Expo Router migration: file-based routing in `app/` with `AppSessionContext` shared state
  provider, deep-link support, and capture-protection integration (T2-A)
- Per-route throttle overrides: `POST /auth/burner` 5/min, `POST /auth/refresh` 20/min,
  `GET /chats/:id/availability` 30/min (T2-H)
- Observability stack: Prometheus metrics endpoint (`GET /metrics`), Grafana dashboard,
  GlitchTip self-hosted error tracking via `@sentry/node` (T2-F)
- Per-chat TTL selector: 1h / 4h / 24h / session options in the Start screen (T2-G)
- Reanimated 4 migration: composer keyboard tracking, ScanlineWipe, onboarding stagger
  animations all run on the UI thread (T2-C)
- Turborepo pipelines: `build`, `test`, `lint`, `typecheck` with `^build` dependency
  ordering (R-4)
- GitHub issue templates (bug, feature request, security redirect) and PR template (R-6)
- CHANGELOG.md with backfill from git history (R-3)

---

## [0.10.0] — Design System v2 + Production Hardening

### Added
- **Ember Glass v2 design system** (Phases 1–5): ember palette, Plus Jakarta Sans,
  glass-morphism components, ambient background, contrast test harness
- **Electric Violet palette** + Telegram-style animation physics
- Root README with Mermaid architecture diagram and badges (R-1)
- Conventional commits enforcement via commitlint + Husky (R-2)
- EditorConfig + VS Code workspace settings (R-5)
- Swagger / OpenAPI docs at `GET /v1/docs` (T3-D)
- Docker Compose local dev stack + `DEVELOPMENT.md` (T2-E)
- Privacy-respecting read receipts (T2-B)
- FlashList v2 for message list — improved scroll performance (T2-D)
- Safety Numbers UI in ChatScreen for E2EE key verification (T1-F)
- Deep linking and share links via universal links (T1-G)
- Typing indicators wired end-to-end (T1-C)
- Refresh token family tracking and reuse detection (T1-E)
- Roster and prekey bundles migrated from in-memory to Redis (T1-D)
- GitHub Actions CI, Dependabot, message limit raised to 1000, API versioning (`/v1`),
  WS connection timeout (T1-A/B/H/I)
- Health check with Redis dependency verification (T2-I)
- AGPL-3.0 license, CORS hardening, SECURITY.md, CONTRIBUTING.md (pre-release blockers)
- PM2 + Cloudflare Tunnel self-hosted backend setup
- Idempotent macOS backend setup script (`scripts/server-setup.sh`)

### Changed
- Message character limit raised from 160 to 1000
- Health endpoint response restructured: `{ status, checks: { redis } }`

---

## [0.9.0] — Random Chat + User-Defined Chat IDs

### Added
- Random Chat matchmaking (atomic Lua + Redis queue)
- User-defined chat IDs
- Participant join notification
- Two-person chat limit enforcement server-side
- Startup offline screen with animated signal-lost UI

---

## [0.8.0] — E2EE v1 + Major UX Overhaul

### Added
- End-to-end encryption v1 (X3DH + Double Ratchet)
- Onboarding and Settings screens
- Optimistic message delivery with pending/failed states
- Message deletion (self-delete with two-step confirm)
- Screen capture protection (`expo-screen-capture`)
- Panic wipe — two-step confirmation, server-side hard delete
- Short (12-char) alphanumeric chat IDs
- Android keyboard inset / safe-area fixes

---

## [0.7.0] — Chat Core + Push

### Added
- Real-time chat over Socket.IO with reconnect and message sync
- Presence tracking and wake-up-only push notifications (FCM + APNs)
- Device registration with Redis-persisted device keys
- Refresh token family in Redis

---

## [0.6.0] — Foundation

### Added
- Monorepo workspace (`brnr-api`, `brnr-mobile`, `brnr-contracts`)
- NestJS 11 API with JWT auth, rate limiting, Redis message store
- Expo SDK 54 / React Native 0.81 mobile shell
- Contracts package as single source of truth for shared types and events

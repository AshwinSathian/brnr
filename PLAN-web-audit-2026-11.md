# RFC: BRNR web — full audit (2026-11-06) merged with the open loupe phases

> Status: APPROVED FOR EXECUTION (owner decisions 2026-11-06 below).
> Supersedes the open Phases 3–8 of `PLAN-web-loupe-remediation.md`. That plan's Decisions D1–D24, Appendices A–C and the Appendix D execution protocol still apply unless this file says otherwise. Its open items are carried here, marked `(L3)`…`(L8)`.
>
> **Sources** — seven parallel audits, each verified against code or the live site, in `docs/reviews/audit-web-2026-11-06/`:
> `security.md` (SEC-n), `correctness.md` (COR-n), `code-quality.md` (CQ-n), `web-quality.md` (WQ-n, Lighthouse), `a11y.md` (A11Y-n, axe + keyboard), `ux.md` (UX-n), `tests-ops.md` (TO-n).
> Skills used: owasp-security, best-practices, vercel-react-best-practices, vite, ponytail-audit, tech-debt, web-quality-audit, performance, core-web-vitals, web-perf, accessibility, accessibility-review, web-design-guidelines, design-taste-frontend, ux-copy, vitest, testing-strategy.

## Baseline (2026-11-06, main @ a8a66e8)

- Lighthouse (live): Perf 96–100, A11y 100, Best Practices 92 (Cloudflare beacon blocked by CSP), SEO 91. Mobile LCP 2.5–2.7 s, gated by the boot sign-in call.
- axe: 0 violations on every route except Chat (3–4 rules: no `<main>`/`<h1>`, `aria-prohibited-attr` on receipts).
- Tests: web vitest 236/236 (20.5 % line coverage; `useChatSession` 0 %), API jest 105/105 (71.7 %). CI red (brnr-mobile).

## Owner decisions (2026-11-06)

- **O1** Audit, then merge into one plan (this file). Fix and deploy per phase, on `main`, as before.
- **O2** Scope: web plus the API surface it uses, plus infra (headers, Worker, Redis, PM2).
- **O3** Dedicated BRNR Redis on `127.0.0.1:6380`: persistence off, `maxmemory 256mb`, `noeviction`, `requirepass`. Purge BRNR keys from the shared instance after cut-over. The owner installs the LaunchAgent once.
- **O4** Rewrite `useChatSession` as a tested `ChatSession` class + pure reducer **before** the room-phase work.
- **O5** UX: one-action Start page (replaces the L5 timer radio group on Start); tap-to-select message actions on touch (keyboard "Message actions" button kept); visible burn on every bubble + header countdown; new tagline (drop "Two people. One code. Gone within a day.").
- **O6** New features: discreet mode + quick exit; Undo for delete-for-both; QR + real invite page; opt-in join notification.

## Owner-only steps (cannot be done from a session)

- [ ] *(Stage Z audit: Wrangler shows a deploy on 2026-11-06 18:33 UTC, after the fix commit, so the deploy is done; the fail-open setting is still unverified.)* Deploy the fallback Worker changed in Phase H: `cd infra/fallback-worker && npx wrangler deploy --env=""` (the session's deploy was blocked by the permission classifier). Then set both BRNR Worker routes' request-limit failure mode to **Fail open**.
- [ ] Optional: Cloudflare → Caching → Purge `https://brnr.ashwinsathian.com/sw.js` and `/robots.txt` (edge copies from before Phase H expire on their own within 4 h).

- [ ] Cloudflare dashboard → Web Analytics → turn off automatic beacon injection for `brnr.ashwinsathian.com` (WQ-5/UX-23). Restores Best Practices 100 and makes the Privacy page true.
- [ ] Cloudflare WAF rate-limit rule on both BRNR hostnames (SEC-4, pairs with the Worker change in Phase H).
- [x] *(done by the owner 2026-11-07: `state = running` under launchd, API reconnected by itself)* **Redis LaunchAgent (Phase R).** BRNR Redis on 6380 is running as a hand-started copy, so a reboot before this step leaves the API without Redis (site shows the fallback page). Run `bash infra/redis/install.sh` from the repo root. It writes `~/Library/LaunchAgents/com.brnr.redis.plist`, stops the hand-started copy (SIGTERM, drops current chats), and runs `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.brnr.redis.plist`. Passwords are kept, so `brnr-api/.env` stays valid. Verify: `launchctl print gui/$(id -u)/com.brnr.redis | grep state` → `running`; `curl -s http://127.0.0.1:3000/v1/health` → `"redis":"ok"` (node-redis reconnects by itself; if not, `pm2 restart brnr-api`).
- [ ] Optional (Phase R): `tmutil addexclusion ~/.brnr/redis` before Time Machine is ever configured (nothing is persisted there today; belt and braces).
- [ ] **Cloudflare Browser Cache TTL (found in Phase S).** The origin sends `Cache-Control: no-cache` for `/sw.js` and `/robots.txt`, but the edge answers `cache-control: max-age=14400` even on a fresh MISS (`curl -sI "https://brnr.ashwinsathian.com/sw.js?x=$RANDOM"`), so the "old edge copy expires" note from Phase H never comes true: it is a zone override. Dashboard → Caching → Configuration → **Browser Cache TTL → Respect Existing Headers** (or a Cache Rule for `brnr.ashwinsathian.com` with "Browser TTL: Respect origin"). Verify: `curl -sI https://brnr.ashwinsathian.com/sw.js | grep -i cache-control` → `no-cache` (same for `/sw-notify.js`, added in Phase 3). Then re-run Lighthouse on `/`, `/start`, `/privacy`.
- [ ] Privacy page warrant canary: confirm it still holds and change "As of October 2026" to the current month (Phase 6 changed its wording, not its date: the date is your attestation).
- [ ] iPhone check of the status-bar style and keyboard/composer behaviour (WQ-9, UX-4) after Phase 5.

Added by Stage Z (2026-11-07):

- [ ] **Purge old edge copies of hashed assets (ZWQ-2).** Cloudflare → Caching → Configuration → Custom Purge → prefix `https://brnr.ashwinsathian.com/assets/`. Verify: `curl -sI https://brnr.ashwinsathian.com/assets/$(curl -s https://brnr.ashwinsathian.com/ | grep -o 'index-[^"]*\.js' | head -1) | grep -i cache-control` → `public, max-age=31536000, immutable`.
- [ ] **Keep the Mac awake and up after a power cut (ZTO-6).** `sudo pmset -a sleep 0 autorestart 1` (today only another project's `com.booklet.awake` holds sleep off). Verify: `pmset -g | grep -E "^ *(sleep|autorestart)"` → `sleep 0`, `autorestart 1`.
- [ ] **An alert that leaves this Mac (ZTO-6).** The probe only posts macOS notifications. Pick a channel (Cloudflare Email Routing `send_email` from the fallback Worker on a 5-minute Cron Trigger, or an ntfy/Pushover POST from `scripts/brnr-probe.sh`) and give me the address/topic; the probe change is small.
- [ ] **Give the test Redis user `+info` (ZSEC-1).** `bash infra/redis/install.sh` from the repo root rewrites the ACL rules (passwords kept) and restarts BRNR's Redis (drops current chats). Until then the memory guard fails open on the test stack only. Verify: `REDISCLI_AUTH=$(awk '$2=="brnr-test"{print substr($4,2)}' ~/.brnr/redis/auth.conf) redis-cli -p 6380 --user brnr-test INFO memory | grep -c used_memory` → a number above 0.
- [ ] **Deploy the fallback Worker with logs off (ZSEC-3).** Cloudflare kept 10 % of its requests for 3 days, longer than the Privacy page's "logs 2 days" and "IP up to a day"; `infra/fallback-worker/wrangler.jsonc` now has `"observability": { "enabled": false }`. Run `cd infra/fallback-worker && npx wrangler deploy --env=""`. Verify: Workers & Pages → the BRNR fallback Worker → Settings → Observability shows "Disabled", and `npx wrangler deployments list | head -5` lists today's deploy.
- [x] *(done in Stage Z: run 42334042141 green after two gate fixes)* **Run CI once on GitHub (ZTO-5)** if I couldn't: `gh workflow run ci.yml && gh run watch`. It now also runs `npm run gates:web` (bundle budget, Lighthouse, mocked e2e with axe).

---

## Phase H — Hotfix and delivery hygiene (~1.5d)

Ship-blockers that need no product decisions. Do first; the service-worker items can strand users on an old client or white-screen them on the next deploy.

- [x] **`/metrics` loopback-only** (SEC-3, TO-1). Reject non-loopback peers or any request carrying `cf-connecting-ip`. AC: `curl https://brnr-api.ashwinsathian.com/metrics` → 404; local curl → 200.
- [x] **`serve.json` caching and rewrites** (WQ-1/2/3). `no-cache` for `/`, `*.html`, `sw.js`, `manifest.webmanifest`, `registerSW.js`; `public, max-age=31536000, immutable` for `/assets/**`; drop `serve -s` and rewrite only extension-less paths to `index.html`. Unknown `/assets/x.js` → 404. Stop serving `serve.json` itself; delete `_redirects` and `wrangler.toml` leftovers (WQ-15). AC: curl headers per path; `/assets/missing.js` → 404.
- [x] **Update flow** (WQ-6, CQ-8, A11Y note). Use `updateSW(true)` from `registerSW`; one code path shared with the `CLIENT_OUTDATED` recovery; handle an installing worker. Delete dead `runtimeCaching` rules and empty `onOfflineReady` (CQ-7).
- [x] **Chunks and precache** (CQ-4, CQ-6, WQ-10/11/12). Fix the `crypto` chunk test to `brnr-e2ee|@noble|zod`; latin-only font subsets, woff2 only, preload the two used weights; compress icons (oxipng or 256-colour) and exclude `icon-source*.svg`. AC: precache ≤ 750 KiB; `index-*.js` ≤ 130 kB.
- [x] **`robots.txt` + noindex** *(robots.txt only: a Disallow hides any noindex from crawlers; see phase log)* (WQ-8): real file; `noindex` meta on `/start`, `/c`, `/chat`.
- [x] **Device token cap** (SEC-1): `@MaxLength(512)` on `token`, and drop it for `platform: web`. **OTP pool cap** (SEC-5): server refuses publishes past 100 stored OTPs per seat. jest for both.
- [x] **Worker never self-DoSes** (SEC-4) *(code + tests done; deploy is an owner step)*: at the daily cap, pass through to origin instead of 503.
- [x] **Headers** (SEC-10): `Cross-Origin-Opener-Policy: same-origin`, `form-action 'none'` in CSP; remove `localhost` origins from production CORS/WS allowlists (TO-16).
- [x] **Deploy safety** (TO-2): `verify` runs `typecheck` for the API, not `nest build`; pre-push never writes `brnr-api/dist`. Playwright default base URL → `:4175` (TO-8). CI: filter out brnr-mobile, add a Redis service (TO-4). `serve` pinned as a brnr-web devDependency and run from `node_modules/.bin` (SEC-8). `npm update` within ranges for zod/multer (TO-13). Fix or delete `test/app.e2e-spec.ts` (TO-7). DEVELOPMENT.md drift (TO-17).
- [x] Exit: Lighthouse re-run on `/`, `/start`, `/privacy`; deploy; curl checks.

## Phase R — Runtime: dedicated Redis, releases, monitoring (~1.5d)

- [x] **Dedicated Redis** *(cut over 2026-11-07; LaunchAgent install is an owner step)* (O3; SEC-2, SEC-1 blast radius, TO-14/15). `infra/redis/brnr-redis.conf` (port 6380, bind 127.0.0.1, `save ""`, `appendonly no`, `maxmemory 256mb`, `maxmemory-policy noeviction`, `requirepass` from `~/.brnr/redis.pass`), LaunchAgent plist `com.brnr.redis`, `scripts/server-setup.sh` entry. API `REDIS_URL` → 6380. Tests use db 15 on the same instance, never production. Cut-over: stop API → point → start → delete `brnr:*` from the shared instance → `BGREWRITEAOF` + `BGSAVE` there so old BRNR data leaves its files. Document in SECURITY.md.
- [x] **Burner repo bounded** *(deleted; the JWT is the proof)* (SEC-6): burners in Redis with TTL (or a capped LRU) so a restart doesn't reject live tokens and memory doesn't grow.
- [x] **Releases + rollback** (TO-3): build into `releases/<sha>/`, atomically swap a `current` symlink, PM2 serves `current`; keep the last 5; `scripts/rollback.sh`. Commit sha in `/v1/health` and a `<meta name="brnr-build">`.
- [x] **Monitoring** (TO-10): watchdog also polls `/v1/health` and the web origin and sends a macOS notification on failure.

## Phase S — Session core rewrite (~5d) (O4)

Target layout in `brnr-web/src/chat/`:
- `state.ts` — pure reducer: messages, roster, presence, room phase (L3 `roomPhase` becomes a selector), errors as **events** not state (CQ-9).
- `session.ts` — `ChatSession` class: socket (typed event maps from contracts, CQ-14), hello/ack, E2EE pipeline, outbox, tab lock, timers; `subscribe/getSnapshot`.
- `useChatSession.ts` — ~40-line `useSyncExternalStore` wrapper with slice selectors.

Fold in, each with a vitest table or a failing test first:
- [x] COR-1 re-request the contact's bundle on presence-online, on the maintenance tick and when the queue is non-empty; server keeps pending requests until the seat publishes.
- [x] COR-2 send from the session's own message store, not React state.
- [x] COR-3 every non-E2EE error surfaces: encrypt failure → Not sent + Retry; decrypt throw → "Couldn't decrypt" row; post-ack throw → error state whose Try again works.
- [x] COR-4 recovery control message retried on failure. COR-6 top up OTPs from the server's count. CQ-20 rebuild the hello bundle per connect.
- [x] COR-5 `forgetChat` closes own connections, listens for `versionchange`, reports `blocked`, retries; never recreate a DB after forget. COR-8 delete ended chats on `ended`, sweep on a timer using server time. COR-11 seat writes await commit; claim + identity update atomic; release lock on identity change.
- [x] COR-7 server dedupes on `clientMessageId`; ack timeout → "Unknown" state that sync resolves. *(shown as "Sending…" until the resync settles it; see phase log)*
- [x] COR-9 queue offline view-once burns. COR-10 hidden ids in IndexedDB per chat. COR-12/CQ-18 reactions optimistic with rollback, no duplicate chips.
- [x] COR-13 server Leave/MessageBurn error handling; grace timers rebuilt on boot.
- [x] SEC-7 panic wipe/Leave/Block also clear sessionStorage and `history.state`.
- [x] CQ-12/13 dead code and duplicate helpers gone, incl. the device repo's push `token`/`getPushTarget` (dead since Phase H).
- [x] AC: `chat/` ≥ 85 % line coverage; `09-lifecycle` 10/10; mocked e2e green.

## Phase 3 — Boot, Start, invite, room phase (~4d) (L3 + O5/O6)

- [x] **Boot without auth** (WQ-4, UX-11): render every route immediately; sign in lazily on the first API action with retry/backoff and a clear inline error. `/` and `/privacy` never call the API. CORS `Access-Control-Max-Age: 600`. AC: mobile LCP < 2.0 s.
- [x] **One-action Start** (O5, UX-1/2): hero "Start a chat"; "Burns after 24 hours · Change" disclosure; one join field accepting a code or a pasted link; "They don't need an app or an account."; short "What our server sees" list.
- [x] *(QR behind a button at every width; see phase log)* **Code card** (L3 CodeCard, UX-3/15): pinned while waiting; QR code (O6) for phone handoff (dependency-free generator or a tiny vetted lib, decide in session); permanent "first person to open this gets the seat" warning; struck through once used. Short waiting placeholder.
- [x] **Invite page** (O6, UX-10): what BRNR is, the timer (carried in the fragment), "only one person can join", one Join action. Nothing hits the network before the tap.
- [x] **Joined moment** (L3): log row with Compare; replaces the toast (UX-24). **Join notification** (O6, UX-14): opt-in Notification API + `navigator.setAppBadge`; `ponytail:` only works while the tab is alive (no push; push was deleted in Phase 2).
- [x] *(Leave + Verify chip land with their dialogs in Phase 4)* Tab title (L3) via React 19 `<title>`, per route (WQ-14, A11Y-7); focus moves to `h1` on navigation. Header per Appendix C. Chat has `<main>` + `<h1>` (A11Y-8, UX-18). UX-12 one code case everywhere.

## Phase 4 — Safety, destructive actions, reports (~3d) (L4)

- [x] *(report preview: the contact's messages only; D9 e2e via session tests; see phase log)* L4 items as written (SafetyNumberDialog, D9, D22, Wipe/Block/Leave dialogs, Report UI) — collapse the triple confirm to one (CQ-16, UX-21).
- [x] *(short phrase: docs/rfc-safety-phrase.md)* **Safety numbers** (UX-16): digits first, Copy, QR show + scan (BarcodeDetector where present); no 3+1 wrapping (A11Y-10). Short committed phrase → separate RFC on the brnr-e2ee track.
- [x] **Undo delete-for-both** (O6, UX-6): 5 s Undo toast before the event is sent.
- [x] **Nickname sanitising** (SEC-9): strip bidi/zero-width/control chars on both server and render; render nickname in a visually separate element from status.
- [x] Report not styled as destructive (UX-19).

## Phase 5 — Message list, accessibility, mobile (~4d) (L5 + O5/O6)

- [x] **Message list rebuild** (CQ-1, CQ-3): memoised bubbles with stable id-based actions; one shared Menu at log level; one shared IntersectionObserver. Fixes the view-once timer restart (CQ-1).
- [x] L5 log semantics (A11Y-1/2/3): `role=log` list, sender text, state text, receipts exposed as text (A11Y-5).
- [x] **Tap-to-select on touch** (O5, UX-7): tap selects, action bar above composer; keyboard/pointer users keep the "Message actions" button + Shift+F10.
- [x] L5 typing indicator in status region, also in an empty chat (A11Y-4). Connectivity: one source of truth across header + banner; delete the dead `daily-limit` state (web `useConnectivity`/`ConnectivityBanner`, Worker limit copy and branches) left by Phase H SEC-4; announce transitions only, no ticking countdown in the live region, "Back online" (A11Y-6). Copied/Link copied announced (A11Y-12); counter announces at thresholds only (A11Y-14).
- [x] View-once: timer starts on first reveal, burn announced (A11Y-13). Disabled reasons as visible helper text (A11Y-15). Dialog initial focus on a control (A11Y-16). Privacy link in-app (A11Y-17). Fieldset without redundant role (A11Y-18). Single native code input (L5, A11Y-11). `[tabindex="-1"]:focus{outline:none}` (UX-9). Quieter composer focus (UX-8). Compact view-once banner (UX-20).
- [x] **Discreet mode + quick exit** (O6, UX-17): setting; messages blurred until pressed; blur on `visibilitychange` hidden; Esc-Esc → `location.replace('/')` with history cleared.
- [x] *(iPhone check stays an owner step)* **Mobile** (UX-4, CQ-19): `interactive-widget=resizes-content`, drop the `scrollTo` hack and UA sniff; landscape safe areas. 320-px header on two rows max (A11Y-9).
- [x] AC: axe 0 on Chat (waiting, paired, receipts), keyboard-only full flow in e2e with axe in the a11y spec (TO-9).

## Phase 6 — Copy, claims, metadata (~1.5d) (L6)

- [x] L6 items (`ttlCopy`, Appendix B, manifest keys). New tagline (O5) written with copywriting + humanizing-writing; no three-fragment pattern.
- [x] Burn explainer per real timer; what can't be stopped (screenshots, photos); "Not independently audited" (UX-13).
- [x] *(manifest keeps one dark colour; see phase log)* `translate="no"` on wordmark, codes, digits (UX-22). OG/Twitter meta + `og:image` for invite previews, without the code (WQ-7). Manifest: light/dark colours, screenshots, precached (WQ-13); SVG favicon with outlined "B".

## Phase 7 — Ash & Ember finish + visible burn (~2.5d) (L7 + O5)

- [x] L7 items (expiry as material, 600 ms burn moment, accent allowlist, tell greps, design-system docs).
- [x] **Visible burn** (O5, UX-5): header countdown to chat end; burn-down glyph with a text equivalent on every bubble, both sides; works without colour.

## Phase 8 — Return path, tooling, close-out (~2d) (L8)

- [x] L8 return list from local seats (uses COR-8 cleanup).
- [x] Lint/TS strictness (CQ-11, TO-11/12): react-hooks recommended, `typescript-eslint` type-checked (`no-floating-promises`), jsx-a11y, `--max-warnings 0`; API `strict: true`; typecheck e2e + configs; web `noUncheckedIndexedAccess`. *(jsx-a11y not installed: its peer range stops at eslint 9 and the repo is on eslint 10; axe in e2e covers the runtime. See phase log.)*
- [x] Tests (TO-5/6/9): API refresh-token, device and JWT-strategy specs; replace fixed e2e sleeps; `forbidOnly` always.
- [x] Full re-verification: Lighthouse, axe sweep, `09-lifecycle`, production curl/lsof checks. *(Lighthouse against origin and edge separately: Browser Cache TTL is still the zone override; see phase log.)*

## Out of scope / deferred

- zod → `zod/mini` inside brnr-e2ee (CQ-5): next brnr-e2ee release, separate repo.
- Lazy routes (CQ-17): only after Phase 3 boot work; measure first.
- brnr-mobile: out of scope (unchanged).

## Execution

Follow Appendix D of `PLAN-web-loupe-remediation.md`, with this file as "the plan" and `docs/reviews/audit-web-2026-11-06/phase-log.md` as the phase log. Order: H → R → S → 3 → 4 → 5 → 6 → 7 → 8.

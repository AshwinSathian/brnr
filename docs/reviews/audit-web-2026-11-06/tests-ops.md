# BRNR audit: tests, tooling, CI, dependencies, ops (web + API)

Date 2026-11-06, main @ a8a66e8. No repo edits, no builds into live dist, no pm2 actions. Coverage-v8 was installed into the scratchpad and symlinked into node_modules only for the run. The link has been removed and `git status` is clean.

## Results

| Check | Result | Time (wall) | Notes |
|---|---|---|---|
| `npm -w brnr-web test` (vitest 5.0.5) | 7 files, **236/236 pass** | 1.1 s | Passed 4 of 4 runs, no flakes. Default node environment. No DOM or component tests. |
| `npm -w brnr-web run lint` | 0 errors, 0 warnings | 1.2 s | Only 2 react-hooks rules are on (see TO-11) |
| `npm -w brnr-web run typecheck` | clean | 1.6 s | `include: ["src"]` only |
| `npm -w brnr-api test` (jest 30) | 10 suites, **105/105 pass** | 3.9 s | Passed 5 of 5 runs, no flakes. 5 suites use the machine's real Redis, and 0 `brnr-jest:*` keys were left behind. |
| `npm -w brnr-api run lint` / `typecheck` | clean | 2.6 s / 1.3 s | |
| `npm -w brnr-api run test:e2e` | **1/1 FAIL** | 1.1 s | Rotten spec that no script runs (TO-7) |
| Web coverage (v8, `src/**`) | **20.5 % lines**, 14.9 % branches | 1.3 s | Report: `scratchpad/coverage/` |
| API coverage (jest) | **71.7 % lines** | ~4 s | Report: `scratchpad/coverage-api/` |
| `tsc --strict` on brnr-api | 0 errors | | So `strict: true` costs nothing to turn on |
| `tsc --noUncheckedIndexedAccess` on brnr-web | 30 errors | | |
| react-hooks v7 `recommended-latest` on brnr-web | 8 errors | | All `set-state-in-effect` |
| GitHub CI (`gh run list`) | Last run **failed** (2026-11-02) | | Fails on brnr-mobile typecheck (26 TS errors) |
| `npm audit --omit=dev` | 23 advisories (9 high) | | Only 2 are in the web/API tree, and neither is reachable (TO-13) |

### Coverage by critical module

| Module | Lines | Comment |
|---|---|---|
| web `hooks/useChatSession.ts` (1053 LOC) | **0 %** | The core of the app: hello/ack, refusals, reconnect, queue flush, view-once. Only the e2e suite reaches it. |
| web `pages/ChatPage.tsx`, `StartPage.tsx`, `hooks/useConnectivity.ts`, `api/chats.ts`, all components | 0 % | |
| web `api/client.ts` | 94 % | Good: covers refresh single-flight and the burner re-register path |
| web `crypto/e2ee/index.ts` (adapter) | 85 % | Uncovered: 394-395 and 409-445 |
| web `crypto/e2ee/store.ts` | 87 % | |
| web `lib/*` (messageMerge, sendQueue, chatCode) | 76-100 % | |
| API `chat/chat.gateway.ts` | 77 % | |
| API `chat/seats.repo`, `chats.service`, `reports.service`, `lua.ts` | 92-100 % | |
| API `auth/repos/refresh-token.repo.ts` | **38 %** | Token rotation is auth-critical |
| API `devices/*` (service, controller), `devices/repos/device.repo.ts` | **0 % / 39 %** | |
| API `auth/jwt.strategy.ts`, `health/*`, `metrics.controller` | 0 % | |

## Findings

### TO-1 · High · `/metrics` is public and unauthenticated through the tunnel
- **Evidence:** `main.ts:92` excludes `metrics` from the `v1` prefix. The `brnr-api.ashwinsathian.com` ingress forwards every path to :3000. `curl https://brnr-api.ashwinsathian.com/metrics` returns 200 with `brnr_ws_connections_active 2`, `brnr_messages_sent_total`, `brnr_chats_created_total`, `brnr_seat_claim_total{result}`, `brnr_wipes_total` and `nodejs_version_info`. Anyone can poll this to see when people are chatting and how much, which is traffic metadata for a privacy app. Nothing in production scrapes it (TO-10).
- **Fix:** Allow only loopback in `MetricsController`. Simplest is to check `req.socket.remoteAddress` and reject any request that has `CF-Connecting-IP`. Alternatively, add a cloudflared ingress rule `path: ^/metrics` → `http_status:404` ahead of the API rule. Or delete the module until something scrapes it.
- **Effort:** S

### TO-2 · High · `git push` rebuilds live `brnr-api/dist` from any branch
- **Evidence:** `.husky/pre-push` → `npm run check:all` → `verify` → `npm -w brnr-api run build` (`nest build` into `dist`). PM2 runs `dist/main.js` (`ecosystem.config.js`). Pushing an unmerged branch rewrites the production code on disk without a restart. The next crash, `max_memory_restart: 512M`, watchdog `pm2 resurrect` or reboot silently starts that branch. DEVELOPMENT.md:100 documents this but does not prevent it. The stale `.git/hooks/pre-push` (which also runs `pm2 restart`) is shadowed by `core.hooksPath=.husky/_` and adds confusion.
- **Fix:** In `verify`, replace `npm -w brnr-api run build` with `npm -w brnr-api run typecheck`, which already exists and is clean. Build `dist` only from `~/.brnr/deploy.sh` on main. Delete `.git/hooks/pre-push`.
- **Effort:** S

### TO-3 · High · No rollback for a bad web (or API) build
- **Evidence:** `vite build` empties `brnr-web/dist` in place, and `serve` reads it live. While it builds, the site serves missing chunks. No previous build is kept, and no commit stamp is embedded (no `define`, and `/v1/health` has no version), so nobody can tell which commit is live. Rollback means `git checkout` plus a rebuild. API: `deploy.sh` also builds in place.
- **Fix:** Build into `releases/<sha>/` (web `--outDir`, API `tsc --outDir`), then swap `dist -> releases/<sha>` atomically with `ln -sfn` and keep the last 3. Rollback is one `ln -sfn` (plus `pm2 restart` for the API). Inject `__BUILD_SHA__` via Vite `define` and add the SHA to `/v1/health`.
- **Effort:** M

### TO-4 · Medium · CI is manual-only and broken
- **Evidence:** `ci.yml` has only `workflow_dispatch`. The last run (41443098296, 2026-11-02) failed at `brnr-mobile#typecheck` because `turbo run build lint typecheck test` still picks up brnr-mobile through the root `workspaces`. The job has no Redis service, so after the mobile fix the 5 real-Redis suites (seats, gateway, message-store, chats.controller) would fail. The plan's risk table assumes "docker-compose service in CI".
- **Fix:** Add `--filter='!brnr-mobile'` (or drop mobile from `workspaces`) and add a `services: redis:7` block. Otherwise delete `ci.yml` so it does not suggest safety it doesn't give.
- **Effort:** S

### TO-5 · Medium · Web unit coverage is 20 %, and `useChatSession` has none
- **Evidence:** See the table. There is no jsdom/happy-dom and no testing-library. Hook logic is checked only by `09-lifecycle.spec.ts`, which is skipped unless `E2E_LOCAL_STACK=1`, so `check:all` never runs it. Phase 2's bug list (phantom presence, concurrent hellos, pre-ack events, stuck queue, stall mid-hello) consists of regressions that unit tests could pin.
- **Fix:** Move the hook's decisions into pure modules, the same way `messageMerge` and `sendQueue` are done: a hello/ack/refusal state reducer, a reconnect/backoff policy and the pre-ack event buffer. Add vitest tables for each. Optionally add `@testing-library/react` + `happy-dom` and a fake socket for a few `renderHook` cases.
- **Effort:** M–L

### TO-6 · Medium · API auth and device paths have gaps
- **Evidence:** `refresh-token.repo.ts` 38 %, `device.repo.ts` 39 %, `devices.service/controller` 0 %, `jwt.strategy.ts` 0 %, `health` 0 %.
- **Fix:** Add real-Redis specs (the `realRedis()` helper exists) for refresh rotation, reuse/revocation, expiry, and device register/revoke ownership. Add one supertest test for `/v1/health` returning 200 and 503.
- **Effort:** M

### TO-7 · Medium · `test/app.e2e-spec.ts` is rotten and runs nowhere
- **Evidence:** `npm -w brnr-api run test:e2e` gets 500 instead of 200. `MockRedisService` has no `ping()`, and the spec expects the old body `{ok:true}` instead of `{status,checks}`. No script calls it: it is absent from `check:all` and CI.
- **Fix:** Add `ping: async () => true` and the current body, then run it from `test` (move it under `src` as `*.spec.ts`). Or delete it.
- **Effort:** S

### TO-8 · Medium · Playwright defaults to production
- **Evidence:** In `playwright.config.ts`, `baseURL` defaults to `http://localhost:4174` (the live PM2 server). A bare `npx playwright test` loads production. Mocked specs intercept `/v1/*`, but anything unmocked goes to production. Only `09-lifecycle` is guarded.
- **Fix:** Default to `http://127.0.0.1:4175` (the local stack), and require an explicit `E2E_BASE_URL` for production smoke tests.
- **Effort:** S

### TO-9 · Low-Med · E2E health: fixed sleeps, and the a11y spec has no axe
- **Evidence:** 17 `waitForTimeout` calls. `03-settings` has 6 (200-400 ms), `07-accessibility` waits 2 s and 3 s, `04-routing` 1 s, and `09-lifecycle` 20 s (the intended queue window) plus 1 s. The plan's goal is "axe finds 0 violations on Start, Join, Chat and dialogs", yet `07-accessibility.spec.ts` only checks aria-labels and overflow, and no axe dependency exists. No `.only`/`.fixme`. `forbidOnly` is set only when `CI` is set, so it never applies locally.
- **Fix:** Replace sleeps with web-first assertions (`toBeVisible`/`toHaveAttribute`). Add `@axe-core/playwright` scans on the 4 screens plus open dialogs. Set `forbidOnly: true` unconditionally.
- **Effort:** M

### TO-10 · Medium · Production has no monitoring or alerting
- **Evidence:** `observability/prometheus.yml` targets `api:3000`, which exists only in docker-compose. Nothing scrapes production. PM2 restarts only on crash or memory. `pm2-watchdog.sh` watches the PM2 daemon, not `/v1/health`. The fallback Worker shows a down page but notifies no one. A hung event loop or Redis down (health returns 503) would go unnoticed.
- **Fix:** Add a Cloudflare Health Check (or a free uptime monitor) on `https://brnr-api…/v1/health` with email alerts. Alternatively, add a `curl` to the watchdog loop that sends an `osascript` notification after N consecutive failures.
- **Effort:** S

### TO-11 · Low · ESLint coverage is thin
- **Evidence:** `brnr-web/eslint.config.mjs` enables only `rules-of-hooks` and `exhaustive-deps`, 2 of the 17 rules in react-hooks v7 `recommended-latest`. Turning on the rest finds 8 `set-state-in-effect` errors: ReportModal.tsx:62, ChatHeader.tsx:72, Composer.tsx:30, SettingsDrawer.tsx:55, useChatSession.ts:486, useConnectivity.ts:87 and :101, ChatPage.tsx:150. No `eslint-plugin-jsx-a11y`. The web uses non-type-checked `tseslint.configs.recommended`, so `no-floating-promises` and `no-misused-promises` are off. Both matter for socket and crypto async code; the API has them. `eslint src` has no `--max-warnings 0`, so exhaustive-deps warnings never fail.
- **Fix:** Use `reactHooks.configs["recommended-latest"]`, add `jsx-a11y` recommended, switch to `recommendedTypeChecked` with `projectService`, and add `--max-warnings 0`. Fix the 8 findings, which are mostly derived state or a reset on a key change.
- **Effort:** S–M

### TO-12 · Low · TypeScript strictness
- **Evidence:** The API tsconfig has no `strict` and lists 4 flags one by one. `tsc --strict` reports 0 errors. The web has `strict` but not `noUncheckedIndexedAccess`, which would flag 30 sites. Byte and array indexing in the crypto paths makes it worthwhile. The web `include: ["src"]` leaves `tests/e2e/*.ts`, `vite.config.ts` and `playwright.config.ts` unchecked.
- **Fix:** Set API `"strict": true` (free). Turn on web `noUncheckedIndexedAccess` and fix the 30 sites. Add a `tsconfig.node.json` for configs and e2e.
- **Effort:** S

### TO-13 · Low · Dependencies
- **Evidence:** Of 23 advisories (`npm audit --omit=dev`), 2 are in the web/API tree. **zod 4.6.5** in brnr-api has GHSA-mrhx (memory), but zod is used only for `env.schema.ts`, so it is not reachable. brnr-e2ee already pulls 4.6.6. **multer 2.4.0** comes in via `@nestjs/platform-express 12.2.0` (DoS), but there are no upload routes, so it is not reachable. Both fixes are inside existing ranges. The other 21 (expo, postcss, node-forge, …) are in the brnr-mobile tree only; Vite's postcss is 8.5.31 and fixed. Outdated, minor/patch only: Nest 12.2 → 12.4, vitest 5.0.5 → 5.1.0, vite 8.3.6, react-router-dom 7.18.5, lucide-react 1.70, redis 6.3.1, typescript-eslint 8.72.1, eslint 10.14. TypeScript 7 is available; hold it. Keeping brnr-mobile in `workspaces` keeps 21 advisories in the lockfile and the audit noise.
- **Fix:** Run `npm update -w brnr-api -w brnr-web`. Drop brnr-mobile from root `workspaces` (it is already out of scripts).
- **Effort:** S

### TO-14 · Low · Tests and the test stack share production Redis
- **Evidence:** `src/test/real-redis.ts` defaults to `redis://127.0.0.1:6379` (db 0, the production keyspace) with a `brnr-jest:<rand>:` prefix. The DEVELOPMENT.md test API also uses db 0 with `brnr-e2e:`. Redis has no `maxmemory` and is shared with other apps. Prefix isolation holds today (0 leftover keys), but a bug in a cleanup pattern would hit production keys.
- **Fix:** Default `REDIS_TEST_URL` to `redis://127.0.0.1:6379/15` (one line) and use `/14` for the test stack.
- **Effort:** S

### TO-15 · Low · Redis persistence vs "burned"
- **Evidence:** `appendonly yes` and `save 3600 1 300 100 60 10000`. Deleted, wiped and expired message ciphertext stays in the AOF and RDB on disk until a rewrite or the next save. MAINTENANCE.md says to run `BGREWRITEAOF` "if large", which is manual. Ciphertext is E2EE, so the impact is low, but it does not match "burns" literally. Off-machine backups do not exist, and for a burner app that is arguably correct. Record it as a decision.
- **Fix:** Decide between persistence off for BRNR's keys (needs a separate Redis instance) and an auto-rewrite schedule (`auto-aof-rewrite-percentage`). Document the choice in SECURITY.md.
- **Effort:** S

### TO-16 · Low · Production CORS allows localhost origins
- **Evidence:** `brnr-api/ecosystem.config.js` sets `ALLOWED_ORIGIN` and `ALLOWED_WS_ORIGIN` to include `http://localhost:4174` and `http://localhost:5173` with `NODE_ENV=production`.
- **Fix:** Use only `https://brnr.ashwinsathian.com` in production. The local stack has its own API on :3200.
- **Effort:** S

### TO-17 · Low · Doc drift
- **Evidence:** DEVELOPMENT.md:72 says the API tests need "no Redis needed — uses in-memory mocks", but 5 suites need real Redis (line 135 of the same file says so). DEVELOPMENT.md:82 gives the health body as `{"ok":true,"redis":"up"}`; the actual body is `{"status":"ok","checks":{"redis":"ok"}}`.
- **Fix:** Correct both lines.
- **Effort:** S

## Working as intended
- **Log rotation:** the LaunchAgent `com.brnr.logrotate` is loaded and has run (the `.1.gz` files are dated 00:05). Logs total 60 KB.
- **PM2:** brnr-api and brnr-web are online with 0 restarts. Both bind loopback only. The launchd watchdog is running.
- **Hooks:** `pre-commit` runs the full unit suite (~5 s, fine). `commit-msg` runs commitlint. `check:all` also runs `npm audit signatures` and the license audit.
- **Test speed:** unit suites are fast (web 1 s, API 4 s). Real-Redis specs isolate by prefix and clean up.

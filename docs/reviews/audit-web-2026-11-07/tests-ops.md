# BRNR re-audit: tests, tooling, CI, dependencies, ops (web + API)

Date 2026-11-07, main @ e14a4c3. Read-only on code and config. No builds into `dist`/`releases`, no pm2 or launchctl actions. Coverage reports went to the scratchpad. Side effects of running the documented gates: `npm run check:all` rebuilt `brnr-contracts/dist` from main (see ZTO-1) and the typecheck wrote `tsconfig.tsbuildinfo` into the live API release (see ZTO-8). Both runs were from main, the same commit that is live, so nothing live changed. The e2e runs used the local stack that was already running (`:4175` web `dist-e2e` built 07:05, which is one web commit behind HEAD: fb57544 only changes the 2-day quick-exit expiry; `:3200` API).

Untracked files that appeared during the audit and are not mine: `scripts/bundle-budget.mjs`, `scripts/bundle-budget.test.mjs`, `scripts/web-budgets.mjs` (07:18–07:19). They are not on HEAD, so this report treats the bundle budget as missing.

## Results

| Check | Result | Time (wall) | Notes |
|---|---|---|---|
| `npm -w brnr-web test` (vitest 5.0.5 + v8) | 11 files, **423/423 pass**, 3 of 3 runs | 3–4 s | No flakes. Floor `lines: 85` on `src/chat/**` only: 96.91 % lines, 86.5 % branches |
| Web coverage, all of `src/**` (scratch run) | **55.3 % lines**, 45.4 % branches | 3.4 s | All components, pages, hooks and `App.tsx` at 0 % (see table) |
| `npm -w brnr-web run lint` | 0 errors, 0 warnings | 3 s | `recommendedTypeChecked` + react-hooks `recommended-latest`, `--max-warnings 0`, includes `tests/` and configs |
| `npm -w brnr-web run typecheck` | clean | 3 s | `src` + `tsconfig.node.json` (e2e, configs) |
| `npm -w brnr-api test` (jest 30) | 17 suites, **142/142 pass**, 3 of 3 runs | 7 s | No flakes. No "worker failed to exit" warning any more. Real-Redis suites on 6380 db 15 as `brnr-test` |
| API coverage (jest) | **81.2 % lines**, 79.5 % stmts | ~8 s | No `coverageThreshold` |
| `npm -w brnr-api run lint` / `typecheck` | clean / clean | 3 s / <1 s | `strict: true`, `--max-warnings 0` |
| `npm -w @brnr/contracts run typecheck` | clean | 1 s | |
| e2e mocked, chromium (`E2E_BASE_URL=…:4175`) | **102 passed**, 29 skipped, 0 failed | 41 s | Skipped: 28 in `09-lifecycle` (needs `E2E_LOCAL_STACK`), 1 render-profile (needs a profile build) |
| e2e `09-lifecycle`, chromium, after 65 s | **28/28 pass** | 5.7 min | Real sockets against API :3200 / Redis db 15 |
| `npm run check:all` | **exit 0** | 34 s | signatures (1851 verified, 376 attestations), script tests 26/26, web-tells clean, verify, web typecheck/lint/test, licences |
| License audit | 956 production packages, 0 copyleft, 0 unknown | <1 s | 2 hand-reviewed entries (`pause`, `requireg`) |
| `npm audit --omit=dev` | 22 advisories (8 high, 13 moderate, 1 low) | | 21 are in the brnr-mobile tree. Web/API: only **multer 2.4.0** (high, not reachable) (ZTO-11) |
| GitHub CI (`gh run list`) | Last run **failed**, 2026-11-02 | | `workflow_dispatch` only. Not run since the Phase H fix, so the new config is unproven (ZTO-5) |
| Husky hooks | pre-commit `npm test`, pre-push `check:all`, commit-msg commitlint | | `core.hooksPath=.husky/_`; no stale `.git/hooks/pre-push` |
| Releases | web `dist → 20261107T014427-7655987`, API `dist → 20261107T012554-6c7d1e0` | | 5 kept per app. Matches `brnr-build` meta and `/v1/health` `build`. Two `-dirty` releases in the history (ZTO-2) |
| PM2 (`pm2 jlist`, read-only) | brnr-api online (10 restarts, 26 min up), brnr-web online (3 restarts) | | Node 24.19.0 for both. `brnr-api.err.log` and `brnr-web.err.log` empty, so the restarts were deploys, not crashes |
| LaunchAgents (`launchctl print`) | `com.brnr.redis` running (never exited), `com.brnr.pm2` running, `com.brnr.logrotate` last exit 0 | | |
| Probe | `~/.brnr/brnr-probe.sh` = `scripts/brnr-probe.sh`; state `0` | | Alerts this Mac only (ZTO-6) |
| Logrotate | installed copy = repo copy; 4 `.1.gz` files, all from 00:05 today | | Logs total ~55 KB. No IPs other than 127.0.0.1, no chat codes |
| Production | `/v1/health` ok, `/metrics` **404**; listeners 3000/3200/4174/4175/6380 on 127.0.0.1 | | 6379 (Homebrew Redis, not BRNR's) also binds `::1` |

### Coverage by critical module

| Module | Lines | Comment |
|---|---|---|
| web `chat/session.ts` (1343 LOC, the session core) | **98.1 %** | Was `useChatSession` at 0 %. The hook is now a 30-line shell |
| web `chat/state.ts` (reducer, `roomPhase`) | 100 % | |
| web `crypto/e2ee/index.ts` / `store.ts` | 86.2 % / 84.7 % | No floor covers them |
| web `api/client.ts` | 96 % | `api/chats.ts` 0 % |
| web `lib/*` | 38–100 % | `openChat.ts` 38 %, `quickExit.ts` 50 % (the DOM half; e2e covers it), `returnList.ts`, `sendQueue.ts`, `qr.ts`, `messageMerge.ts` 100 % |
| web `pages/*`, `components/**`, `hooks/useConnectivity.ts`, `App.tsx` | **0 %** | About 800 statements. Only e2e reaches them |
| API `chat/chat.gateway.ts` | 81.5 % | |
| API `chat/seats.repo`, `chats.service`, `reports.service`, `lua.ts`, `room.ts` | 92–100 % | |
| API `auth/repos/refresh-token.repo.ts` | **96.2 %** | Was 38 % |
| API `devices/devices.service.ts` / `device.repo.ts` / `devices.controller.ts` | 100 % / 100 % / **0 %** | |
| API `auth/jwt.strategy.ts`, `health.controller.ts` | 100 % | Were 0 % |
| API `messages/message-store.service.ts` | 84.1 % | |
| API `redis/redis.service.ts` | 79.4 % | |
| API `metrics/metrics.controller.ts` | 72.7 % | The loopback-only guard is covered |

## Findings

### ZTO-1 — Medium — `git push` and deploys still rewrite a live runtime file: `brnr-contracts/dist`
- **Where:** root `package.json` `verify` (`npm run build:contracts && …`), which `check:all` and so `.husky/pre-push` run. `~/.brnr/deploy.sh` and `scripts/server-setup.sh` step 8 do the same. `scripts/release.mjs` (its `ponytail:` note).
- **Evidence:** `build:contracts` runs `clean` (`rmSync('dist')`) and then two `tsc` passes. The live API loads `@brnr/contracts` at runtime: `node_modules/@brnr/contracts → ../../brnr-contracts`, and `chat.gateway.ts`, `room.ts`, `chats.service.ts`, `message-store.service.ts` and others import values such as `CHAT_ROOM_PREFIX` and `DELETE_TOKEN_HASH_ALGO`, not just types. After my `check:all`, `brnr-contracts/dist/index.js` had mtime 07:19:55. So pushing any branch replaces the contracts that production will load on its next restart, which can be a crash, `max_memory_restart` or a watchdog resurrect. A restart in the gap between `rm` and `tsc` fails to resolve the module. `rollback.sh` cannot undo this (MAINTENANCE.md says so). This is the same class of problem as TO-2, one directory over.
- **Fix:** Make each API release carry its own contracts. In `buildInto` for `api`, copy `brnr-contracts/{package.json,dist}` into `releases/.tmp-<id>/node_modules/@brnr/contracts/`. Node resolves the nearest `node_modules` first, so `releases/<id>/chat/*.js` gets the copy, and a rollback then rolls back contracts too. Keep `verify` as it is.
- **Effort:** S

### ZTO-2 — Medium — Nothing stops a deploy from an unmerged or dirty tree, and the README tells people to run one
- **Where:** `scripts/release.mjs` main block; `README.md:151`.
- **Evidence:** `release.mjs` stamps `-dirty` but builds anyway, on any branch. `brnr-api/releases/20261107T011542-4c63053-dirty` and `brnr-web/releases/{20261107T011546-4c63053-dirty,20261107T014355-fb57544-dirty}` exist, so dirty builds have shipped. The web switch is live on the next request. The only guard is a memory note ("never build unmerged branches"). README.md:151, under "CI / Verification", says to run `npx turbo run build lint typecheck test`. turbo's `build` runs `brnr-web`'s `build` (`tsc --noEmit && node ../scripts/release.mjs web`) and `brnr-api`'s (`release.mjs api`). Running it deploys the web app immediately and stages the API, and then it fails on brnr-mobile.
- **Fix:** In `release.mjs`, refuse to build unless `git rev-parse --abbrev-ref HEAD` is `main` and `git status --porcelain` is empty. Allow `BRNR_RELEASE_FORCE=1` as an override and print a warning when it is used. Change README.md:151 to `npm run check:all`.
- **Effort:** S

### ZTO-3 — Medium — The warrant canary has lapsed
- **Where:** `brnr-web/src/pages/PrivacyPage.tsx:75`; MAINTENANCE.md "Monthly".
- **Evidence:** The source and the live bundle (`https://brnr.ashwinsathian.com/assets/index-B5i-Vm9s.js`) both say "As of **October 2026**, BRNR has never received a legal demand…". Today is 2026-11-07. A canary that is not renewed is exactly the signal a canary is meant to send, so a missed chore here reads as a legal event. The only reminder is the MAINTENANCE.md checklist, and no check enforces it.
- **Fix:** Add a vitest case next to `lib/copy.test.ts` that parses the month in the canary and fails when it is more than one calendar month old (allow the first week of the month as grace). `check:all` then blocks pushes until it is renewed. Renew the canary now.
- **Effort:** S

### ZTO-4 — Medium — The e2e suite runs in no gate
- **Where:** `check:all`, `.husky/*`, `.github/workflows/ci.yml`.
- **Evidence:** 131 Playwright tests exist: 102 mocked, 28 real-socket `09-lifecycle` tests (the axe sweep, offline, two tabs, quick exit, return list, keyboard-only flow) and 1 profile test. None of them runs from a script, hook or CI. Every pass in the phase log was a manual run. Meanwhile about 800 statements in pages, components and `useConnectivity` have 0 % unit coverage, so the e2e suite is their only test. Running it takes a hand-built `dist-e2e`, a hand-started API on :3200 and a 60-second pause the operator has to remember (DEVELOPMENT.md steps 1–4).
- **Fix:** Add `scripts/e2e-local.sh` to do DEVELOPMENT.md steps 1–4: build `dist-e2e` for web and API, start both, run the mocked specs, wait 60 s, run `09`, then stop both. Call it from `release.mjs web` before the switch, or make it a documented pre-deploy step (`npm run check:e2e`). A web release that hasn't passed e2e should be the exception.
- **Effort:** M

### ZTO-5 — Low — CI is unproven since its fix, and Dependabot PRs are rotting
- **Where:** `.github/workflows/ci.yml`; GitHub PRs #11–14 and #25.
- **Evidence:** The workflow is `workflow_dispatch` only (owner decision L7). The last run, 41443098296 on 2026-11-02, failed on brnr-mobile before Phase H changed the config, and nothing has run since. The config still skips `test:scripts`, `web-tells.sh`, `check:licenses` and e2e. 5 Dependabot PRs are open (four mobile ones from July, #25 from 2026-10-16 with failing CI). CONTRIBUTING.md says "Dependabot is off".
- **Fix:** Run `gh workflow run ci.yml` once to prove the config. Replace its steps with `npm run check:all` so the two gates can't drift. Close the stale PRs and turn Dependabot off for real, or make the docs say it is on.
- **Effort:** S

### ZTO-6 — Medium — Outage alerts only reach this Mac, and the Mac's uptime depends on another project
- **Where:** `scripts/brnr-probe.sh` (its own `ponytail:` note); `pmset`; `~/Library/LaunchAgents/com.booklet.awake.plist`.
- **Evidence:** The probe posts `osascript` notifications on this Mac only. If the machine is off, asleep or offline, nobody finds out, and the fallback Worker shows its down page in silence. `pmset -g`: `sleep 1` (idle sleep after 1 minute) and `autorestart 0` (stays off after a power cut). Sleep is held off only by `caffeinate -ims` from **`com.booklet.awake`**, another project's LaunchAgent. `server-setup.sh` sets neither. Removing that project would take BRNR down 1 minute after the machine goes idle, with no alert.
- **Fix:** (a) Add a Cron Trigger to the fallback Worker that is already deployed, every 5 min, fetching `/v1/health` and alerting off the machine: Email Routing `send_email`, or an ntfy/Pushover POST, sent once after 3 failures, with state in KV. (b) In `server-setup.sh`: `sudo pmset -a sleep 0 autorestart 1`, or a BRNR-owned `caffeinate -s` LaunchAgent.
- **Effort:** S–M

### ZTO-7 — Medium — Chaos coverage misses the restart cases that every deploy causes
- **Where:** `brnr-web/tests/e2e/09-lifecycle.spec.ts`; `src/chat/session.test.ts`.
- **Evidence:** Covered: going offline (6 cases, up to 90 s after idling past token expiry, then a reload), two tabs plus take-over, `page.clock` (+55 min, +25 h), and server-clock skew in unit tests (`L7: serverNow follows the server's clock`). Not covered:
  - **API restart mid-chat.** Every API deploy is a `pm2 restart` under live users, and presence and grace timers live in that process (MAINTENANCE.md).
  - **Redis restart.** BRNR's Redis does not persist, so a restart drops every chat. The client's reaction (refusal copy, the return list, the queued sends) is untested.
  - **Slow or lossy network** (no CDP `Network.emulateNetworkConditions`).
  - **A browser clock that is off** against the real server, end to end.

  A Redis-restart test can't even be written today, because the test stack shares production's Redis instance (6380, db 15 vs db 0).
- **Fix:** In `09-lifecycle`, have the spec own the test API process (spawn `node dist-e2e/main.js` on :3200) so it can kill and restart it mid-chat and assert reconnect, re-hello and queue flush. Run a throwaway `redis-server --port 6381 --save ''` for the e2e stack and restart it in one test. Add one CDP throttled test (`latency: 400, download: 50_000`) of create, join and send. Add one test with the context clock shifted ±10 min while running in real time.
- **Effort:** M

### ZTO-8 — Low — `typecheck` writes into the live API release
- **Where:** `brnr-api/tsconfig.json` (`incremental: true`, `outDir: ./dist`); the `typecheck` script `tsc --noEmit`.
- **Evidence:** With `incremental` set, `tsc --noEmit` still writes `<outDir>/tsconfig.tsbuildinfo`, and `dist` is the symlink to the live release. `releases/20261107T012554-6c7d1e0/tsconfig.tsbuildinfo` (the live release) has mtime 07:16:03, from this audit's typecheck. Three older releases have the same file. The file is inert, but pre-push and CI are writing into what production runs, which is what TO-2 set out to stop.
- **Fix:** Add `"tsBuildInfoFile": "./.tsbuildinfo"` to `brnr-api/tsconfig.json`, or use `tsc --noEmit --incremental false` in `typecheck`.
- **Effort:** S

### ZTO-9 — Low — Coverage floors are narrow, and the phase log misreports the number
- **Where:** `brnr-web/vite.config.ts` `test.coverage`; `brnr-api/package.json` `jest`.
- **Evidence:** The web floor covers `src/chat/**` only (85 %). The E2EE adapter (`crypto/e2ee`, 85 %), `api/client.ts` and `lib/*` can drop to any level without failing. Across all of `src`, coverage is 55 %. The API has no `coverageThreshold` (81 % lines), and `test/real-redis.ts` is counted as covered source. The phase 8 log says "`src` lines 96.91 %", but that figure is `src/chat` only.
- **Fix:** In vitest, set `include: ["src/**/*.ts"]` and use per-glob thresholds: `src/chat/**` 90, `src/crypto/**` 80, `src/lib/**` and `src/api/**` 80. Leave `.tsx` to e2e. In jest, set `coverageThreshold: { global: { lines: 78 }, "./chat/": { lines: 85 } }` and exclude `test/`.
- **Effort:** S

### ZTO-10 — Low — No bundle budget or Lighthouse gate
- **Where:** `scripts/release.mjs` (web); no LHCI config.
- **Evidence:** The live web release has 656 KB raw / 208 KB gzip of JS, and `index.html` modulepreloads all of it on `/`, including `crypto` (180 KB) and `socketio` (41 KB), which the landing page doesn't need. Lighthouse 100 is measured by hand once per phase. Nothing fails a build that doubles the bundle. Uncommitted budget scripts are in the working tree now (see the header).
- **Fix:** Add a gzip-size check inside `release.mjs web` before the switch, set at the current size plus 10 %: total JS ≤ 230 KB gz, entry ≤ 60 KB gz. Optionally run `lhci autorun` against `:4175` in the ZTO-4 script with `performance ≥ 0.95` and `accessibility = 1`.
- **Effort:** S

### ZTO-11 — Low — Dependencies
- **Where:** `brnr-api` → `@nestjs/platform-express@12.2.0` → `multer@2.4.0`; root `workspaces`.
- **Evidence:** multer 2.4.0 has GHSA-q7qp-rjg7-q26m (high, DoS, fixed in 2.5.0). It isn't reachable, because nothing in `brnr-api/src` uses `FileInterceptor` or multer. `@nestjs/platform-express@12.4.0` pins multer 2.5.0, inside the existing `^12.0.0` range. zod is fixed (TO-13). Outdated packages, all minor or patch: Nest 12.2 → 12.4, vitest/coverage 5.1.0, vite 8.3.6, Playwright 1.65, axe 4.14, lucide 1.70, redis 6.3.1, `serve` 14.2.7 (pinned exact). 21 of the 22 advisories come from brnr-mobile, which is still in root `workspaces`.
- **Fix:** Run `npm update -w brnr-api -w brnr-web`, then `check:all` and e2e. Drop `brnr-mobile` from `workspaces` (no script or CI step uses it).
- **Effort:** S

### ZTO-12 — Low — Doc drift in commands
- **Evidence:**
  - MAINTENANCE.md "If session chats don't end: `redis-cli ZRANGE brnr:grace 0 -1 WITHSCORES`" queries the shared Homebrew Redis on 6379 without auth. BRNR has run on 6380 with ACL auth since Phase R, so the command shows nothing useful. It needs `REDISCLI_AUTH=$(awk '$2=="default"…') redis-cli -p 6380 ZRANGE brnr:grace 0 -1 WITHSCORES`.
  - DEVELOPMENT.md prerequisites say "Node.js 20+ and npm 10+" (engines: 24.19.0, npm 11). Its health example omits `build`.
  - README.md:129 `npm -w brnr-api run start:dev # API on :3000`: :3000 is production on this machine (DEVELOPMENT.md says to use another `PORT`).
  - README "NestJS 11" (it is 12). README:156 says `check:all` covers "mobile"; it doesn't.
  - CONTRIBUTING.md's commit checklist lists three brnr-mobile commands, and the mobile tree no longer typechecks.
  - The `server-setup.sh` header lists 13 steps; the labels go to 12.
- **Fix:** Edit those lines.
- **Effort:** S

### ZTO-13 — Low — A fresh-machine setup doesn't bring up the web app
- **Where:** `scripts/server-setup.sh` steps 8 and 10.
- **Evidence:** Step 8 builds contracts and brnr-api only. Step 10 registers only `brnr-api/ecosystem.config.js`. On a new machine the watchdog's `ensure_brnr` later starts `brnr-web` from its ecosystem file, but `brnr-web/dist` doesn't exist, so `serve` answers 404 until someone builds by hand. The setup's smoke test checks only the API health.
- **Fix:** In step 8, add `"$NPM" -w brnr-web run build`. In step 10, add `pm2 start brnr-web/ecosystem.config.cjs`. In step 12, add `curl -fsS http://127.0.0.1:4174/ | grep brnr-build`.
- **Effort:** S

## Missing guards (summary)

| Guard | State |
|---|---|
| Bundle budget | Missing on HEAD (ZTO-10) |
| Lighthouse CI | Missing; manual per phase (ZTO-10) |
| axe sweep | Present: `07-accessibility` (screens and six dialogs) + `09-lifecycle` (waiting/paired/receipts), but in no gate (ZTO-4) |
| Coverage floors | Web `src/chat` 85 % only; API none (ZTO-9) |
| Chaos: offline 30 s | Covered: 6 offline cases, incl. 90 s offline after 3 min idle past token expiry, then reload (#1) |
| Chaos: two tabs | Covered (one composer, take-over) |
| Chaos: clock | `page.clock` jumps covered; real skew only in unit tests (ZTO-7) |
| Chaos: API restart mid-chat, Redis restart, slow 3G | Missing (ZTO-7) |

## Status of 2026-11-06 findings

| Finding | Status | Evidence now |
|---|---|---|
| TO-1 `/metrics` public | **Fixed** | `https://brnr-api.ashwinsathian.com/metrics` → 404; guard covered in `metrics.controller` spec |
| TO-2 push rebuilds live `dist` | **Partly fixed** | `verify` uses `tsc --noEmit` and no longer builds the API, but it still rebuilds `brnr-contracts/dist` (ZTO-1), and `tsc --noEmit` writes tsbuildinfo into the live release (ZTO-8) |
| TO-3 no rollback | **Fixed** | `release.mjs` + `rollback.sh`, 5 releases kept, build id in health/meta. New gap: no branch/clean guard (ZTO-2) |
| TO-4 CI broken | **Partly fixed** | Config skips mobile and has Redis, but it has not run since; still manual (ZTO-5) |
| TO-5 web coverage / `useChatSession` 0 % | **Fixed for the core** | `chat/session.ts` 98 %, floor 85 %; UI still 0 % (ZTO-4, ZTO-9) |
| TO-6 API auth/device gaps | **Fixed** | refresh-token repo 96 %, devices service/repo 100 %, jwt strategy 100 %, health 100 %; `devices.controller` still 0 % |
| TO-7 rotten `app.e2e-spec.ts` | **Fixed** | `brnr-api/test/` and `test:e2e` removed |
| TO-8 Playwright defaults to prod | **Fixed** | `baseURL` default `http://localhost:4175` |
| TO-9 sleeps, no axe | **Fixed** | 0 `waitForTimeout` in specs (one named `observe()` in helpers for "nothing happens" checks), axe in 07/09, `forbidOnly: true` |
| TO-10 no monitoring | **Partly fixed** | On-box probe with notifications; nothing off the machine (ZTO-6) |
| TO-11 thin ESLint | **Fixed** (jsx-a11y deferred: no ESLint 10 support) | `recommendedTypeChecked`, react-hooks latest, `--max-warnings 0` |
| TO-12 TS strictness | **Fixed** | API `strict`, web `noUncheckedIndexedAccess`, `tsconfig.node.json` |
| TO-13 dependencies | **Partly fixed** | zod 4.6.7; multer 2.4.0 and Nest 12.2 remain; mobile still in workspaces (ZTO-11) |
| TO-14 tests share prod Redis | **Fixed** | Own instance 6380; tests on db 15 as `brnr-test` (ACL limited to `brnr-jest:*`/`brnr-e2e:*`); any db but 15 refused |
| TO-15 Redis persistence | **Fixed** | `save ""`, `appendonly no`; documented in SECURITY.md |
| TO-16 prod CORS localhost | **Fixed** | `ecosystem.config.js` origins are the web origin only |
| TO-17 doc drift | **Partly fixed** | Those two lines fixed; new drift (ZTO-12) |

## Working as intended
- Unit suites are fast and stable: web 3–4 s, API 7 s, 0 flakes in 6 runs. The jest open-handle warning is gone.
- `check:all` runs in 34 s and covers signatures, script tests (release 8, probe 3, logrotate, Worker), web-tells, licences, lint, types and tests.
- Releases: an atomic `rename(2)` swap, builds go to `.tmp-` until they pass, the build id is checked in the output, and failed builds are cleaned up.
- Redis: own LaunchAgent, auth required, `brnr-test` ACL isolation; `realRedis` refuses any db but 15.
- PM2 apps run Node 24.19.0 on loopback. Error logs are empty. Logrotate keeps at most one gzip copy, as the Privacy page promises.

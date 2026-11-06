# Phase log — PLAN-web-audit-2026-11.md

## Phase H — Hotfix and delivery hygiene (2026-11-06)

**Done**
- `/metrics` answers only direct loopback scrapes; anything carrying `cf-ray`/`cf-connecting-ip` or from another peer gets 404 (SEC-3, TO-1).
- `brnr-web/serve.json` (moved out of `public/`, loaded with `-c ../serve.json`, no longer served): `no-cache` on HTML, `sw.js`, `manifest.json`, `robots.txt`; `immutable` on `assets/**`; only extension-less paths rewrite to `index.html` (`"!**/*.*"`), so a missing `.js` is a 404, not HTML (WQ-1/2/3). COOP `same-origin`, CSP `form-action 'none'` (SEC-10). `serve -s` dropped. `_redirects` and `wrangler.toml` deleted (WQ-15).
- One service-worker update path, `src/lib/swUpdate.ts`: the banner and `CLIENT_OUTDATED` both activate the waiting worker and reload on `controllerchange`, with a 6 s fallback (WQ-6, CQ-8). Dead `runtimeCaching` and `onOfflineReady` removed (CQ-7).
- Precache 1282 → 684 KiB: latin-only font subsets, no `.woff`, install icons not precached, manifest precached. Crypto chunk regex fixed for `brnr-e2ee` (main chunk 244 → 114 kB) (CQ-4, CQ-6, WQ-10/11/12).
- `public/robots.txt` disallows `/start`, `/c`, `/chat` (WQ-8).
- Device register DTO no longer has the push `token` field (unbounded; push is gone) (SEC-1). OTP pool capped at 100 per seat (SEC-5).
- Fallback Worker keeps reporting the shared count but never refuses traffic at 95 % (SEC-4).
- Production CORS/WS allowlist is the web origin only (TO-16). `verify`/`typecheck` use `tsc --noEmit`, so `git push` no longer rewrites `brnr-api/dist` (TO-2). Playwright defaults to `:4175` (TO-8). CI skips brnr-mobile and has a Redis service (TO-4). `serve@14.2.6` is a pinned brnr-web devDependency and PM2 runs it from `node_modules` (SEC-8). zod 4.6.7 (TO-13). Dead Nest scaffold e2e spec removed (TO-7). DEVELOPMENT.md drift fixed (TO-17).

**Deviations**
- noindex meta not added: `robots.txt` Disallow already stops crawling, and crawlers never see a noindex on a disallowed page.
- Font preload not added: mobile LCP is gated by the boot sign-in call (Phase 3), not fonts. Revisit after Phase 3.
- Icons not recompressed (no oxipng/pngquant on the machine); excluded from precache instead.
- multer advisory remains (pinned by `@nestjs/platform-express` 12.2.0); no upload route exists.
- `token` removal breaks brnr-mobile registration with native push tokens; brnr-mobile is out of scope (no compat shims).
- Worker deploy blocked by the session's permission classifier → owner step.

**AC evidence**
- `curl https://brnr-api.ashwinsathian.com/metrics` → 404; `curl http://127.0.0.1:3000/metrics` → 200.
- CORS preflight from `Origin: http://localhost:5173` → no `access-control-allow-origin`.
- Origin (`127.0.0.1:4174`): `/`, `/chat`, `/c/abc` 200 `no-cache` + COOP; `/assets/missing.js` 404; `/serve.json` 404; `/sw.js` `no-cache`.
- Public edge: `/` and `/chat` `no-cache` DYNAMIC; `/sw.js` and `/robots.txt` still edge-cached from before (age 2478 s, `max-age=14400`) → expire on their own or purge.
- jest: API 108/108 (new `metrics.controller.spec.ts`, OTP cap test). vitest: web 236/236. Worker `node --test` 12/12. `npm run check:all` exit 0.
- e2e against `serve` + `serve.json` on :4175 with the local API on :3200: mocked suite 89/89 (2 routing failures found and fixed by the extension-less rewrite), `09-lifecycle` 10/10 (5.1 min).

**Review findings**
- Fixed: Reload could do nothing on a first-visit tab (vite-plugin-pwa only reloads on `controlling` when `isUpdate`); now reloads on `controllerchange` + timeout. `lint:fix` glob. Worker README.
- Deferred: dead `daily-limit` UI/copy in web + Worker → Phase 5 connectivity item. Dead device-repo push token code → Phase S CQ-12.
- Deploy note: brnr-web PM2 app must be re-created (`pm2 delete brnr-web && pm2 start brnr-web/ecosystem.config.cjs && pm2 save`), not restarted. Done.

**Follow-ups**
- Owner: deploy Worker + fail-open route mode; optional purge; disable Cloudflare Web Analytics injection.
- Lighthouse re-run after the edge `sw.js` copy expires.
- Next: Phase R (dedicated Redis, releases + rollback, monitoring).

## Phase R — Runtime: dedicated Redis, releases, monitoring (2026-11-07)

**Done**
- BRNR's own Redis (O3, SEC-2, TO-14/15): `infra/redis/brnr-redis.conf` (127.0.0.1:6380, `save ""`, `appendonly no`, `maxmemory 256mb`, `noeviction`), `com.brnr.redis.plist` template, and `infra/redis/install.sh`, which `scripts/server-setup.sh` step 5 now calls instead of `brew services start redis`. The installer is idempotent: it keeps passwords and restarts only when the conf, users or plist changed. Two ACL users live in `~/.brnr/redis/auth.conf` (mode 600). `default` is the API (`+@all -@dangerous +info`: no SAVE/BGSAVE/CONFIG/FLUSH*/SHUTDOWN/KEYS). `brnr-test` can touch only `brnr-jest:*` and `brnr-e2e:*` keys.
- The API runs on 6380 db 0. `brnr-api/.env` is mode 600, and setup rewrites `REDIS_URL` via awk `ENVIRON`, so the password never appears in argv. `realRedis` defaults to `brnr-test` on db 15 and refuses any other db. CI sets `REDIS_TEST_URL=…/15`. DEVELOPMENT.md's test stack uses `brnr-test` on db 15.
- Cut-over: 6380 answered PING only with auth. API reloaded onto 6380 and the smoke test passed. Then 208 `brnr*` keys were deleted from 6379 db 0, followed by `BGREWRITEAOF` + `BGSAVE` there.
- SEC-6: `InMemoryBurnerUserRepo` deleted. `getMe` trusts the guard-verified JWT.
- Releases (TO-3): `scripts/release.mjs`, which `npm -w brnr-{web,api} run build` now runs, builds into `brnr-<app>/releases/.tmp-<id>`. After the checks pass it renames that to `<stamp>-<sha>[-dirty]`, swaps `dist` (now a symlink) with one `rename(2)`, and prunes to 5. A plain `dist` is kept as `00000000T000000-legacy-*`. `scripts/rollback.sh <web|api> [id]` rolls back. `/v1/health` → `build`; web `<meta name="brnr-build">` (Vite `%VITE_BUILD_ID%`). The Dockerfile builds with plain tsc. `dist` symlinks are gitignored, so builds aren't tagged `-dirty`.
- Monitoring (TO-10): `scripts/brnr-probe.sh`, copied to `~/.brnr`, is run by the watchdog every 6th poll (~60 s) against the public API health and web URLs. After 3 failures in a row it posts one macOS notification, and one more on recovery. The watchdog was regenerated from the setup heredoc and kickstarted.
- SECURITY.md has a "Server storage (Redis)" section. MAINTENANCE.md has an "Operations" section (Redis, releases, rollback, alerts). The AOF chore is gone.

**Deviations**
- Secrets are in `~/.brnr/redis/auth.conf` (ACL `user` lines), not `~/.brnr/redis.pass` + `requirepass`. A second, restricted user was needed for tests (security review), and ACL lines carry their own passwords.
- The LaunchAgent is not installed (owner step). To cut over now, 6380 runs as a hand-started copy (`redis-server brnr-redis.conf --daemonize yes` in `~/.brnr/redis`). `install.sh` replaces it with the launchd one. Until then a reboot leaves the API without Redis.
- Release ids are UTC stamps, so `20261106T193137` is 01:01 IST on 11-07.
- `/v1/health` reports the full release id (stamp + sha), not just the sha. It says which build is live and when it was built.
- The API release build is plain `tsc`, not `nest build`. The `@nestjs/swagger` CLI plugin no longer runs, so DTOs without `@ApiProperty` are empty in `/v1/docs` (non-production only).

**AC evidence**
- 6380: unauthenticated `PING` → `NOAUTH Authentication required.`; `default` `BGSAVE` → `NOPERM … 'bgsave'`; `CONFIG GET dir` → `NOPERM`. `brnr-test`: `SET brnr:x` (db 0) → `NOPERM No permissions to access a key`; `FLUSHALL` → `NOPERM`; `SET brnr-jest:x` on db 15 → OK. A shutdown left no dump.rdb.
- `curl https://brnr-api.ashwinsathian.com/v1/health` → `{"status":"ok","build":"20261106T193137-3d91d23","checks":{"redis":"ok"}}`. The API's only Redis socket is `127.0.0.1:57106->127.0.0.1:6380`. 6380 db 0 had 134 keys after the smoke test. The 6379 AOF was last written at 00:08, before the cut-over.
- Web: `brnr-web/dist -> releases/20261106T193206-3d91d23`; `<meta name="brnr-build" content="20261106T193206-3d91d23" />` on origin and edge; precache 684 KiB.
- `serve` follows a swapped `dist` link on the next request without a restart (scratch test: meta changed `…-test` → `BBBB`). `/serve.json` 404, `/assets/missing.js` 404.
- 6379 purge: `brnr` strings before were 209 in dump.rdb, 106 in `.1.base.rdb` and 212,717 in `.1.incr.aof`. After: manifest `appendonly.aof.2.*`, `.1.*` files deleted, 0 in every file. `aof_last_bgrewrite_status:ok`, `rdb_last_bgsave_status:ok`.
- Probe live test (dead URL, temp state): `failed (1..3)` → notification, then `recovered after 3 failed probes`. Watchdog-run probe state updated at 01:05:05. After the kickstart, PM2 still had 5 apps (no duplicates).
- jest 113/113 (new `health.controller.spec.ts`, `real-redis.spec.ts`, getMe-after-restart). vitest 236/236. Script tests 25/25 (release 8, probe 3). `npm run check:all` exit 0.
- e2e against `serve` + serve.json copy on :4175, API :3200 as `brnr-test` db 15: mocked 89/89, `09-lifecycle` 10/10 (5.1 min), 0 NOPERM in the API log. The same results also held before the ACL change, on `default`.
- Production: HSTS, COOP and `no-cache` on `/`; `/metrics` 404; listeners 3000/4174/6380 loopback only (6379 also binds `::1`; not BRNR's). Two-browser smoke test on https://brnr.ashwinsathian.com at 390 light and 1440 dark: create → join → message both ways, 0 console errors. Screenshots in `.playwright-mcp/phase-R/`.

**Review findings**
- Fixed (correctness):
  - A failed build stayed as a rollback target; now it is built in `.tmp-` and renamed only after the checks.
  - A fixed legacy name made the second migration fail after `nest start`; now it is unique.
  - `rollback.sh` had no usage check and could time out on health; now it has both checks and a 20 s retry.
  - `install.sh` wiped production on every setup re-run; it now restarts only on change and retries bootstrap.
  - The Docker build ran `release.mjs` without git; it now uses plain tsc.
  - The gitignore was too broad, and the `dist` symlink was not ignored, which tagged every build `-dirty`. Both fixed.
  - `.tmp-*` leftovers are now pruned.
- Fixed (security):
  - Tests shared the API's all-powerful user; they now use `brnr-test`.
  - `default` could SAVE/BGSAVE/CONFIG and write data to disk; `-@dangerous` blocks that.
  - The password was in argv in setup; it now goes through ENVIRON.
  - `.env` was 644 and `.env.next` was briefly world-readable; now 600 and written under umask 077.
- Accepted:
  - Rollback and prune follow the symlink, not the running process (`ponytail:` in rollback.sh).
  - Tests and production share the 256 MB budget (`ponytail:` in the conf).
  - `brnr-test` can still SCRIPT FLUSH and PUBLISH; the API uses EVAL and no pub/sub.
  - The build id is public; the repo is private.
  - Swagger plugin docs gap (non-production only).

**Follow-ups**
- Owner: Redis LaunchAgent installed 2026-11-07 (`com.brnr.redis` running, pid parent launchd; `/v1/health` redis ok without an API restart). Optional: `tmutil addexclusion ~/.brnr/redis`.
- Jest prints "A worker process has failed to exit gracefully" (an open handle); look at it in Phase S's test work.
- `nest start`/`start:dev` still write over `brnr-api/dist` (deleteOutDir), which replaces the live link. Give dev its own outDir in Phase S or 8.
- `scripts/server-setup.sh` step 12 still writes an unused `.git/hooks/pre-push` (husky's `core.hooksPath` wins); delete it in Phase 8.
- Next: Phase S. Deploys now go through releases: `npm -w brnr-api run build` and `npm -w brnr-web run build` as before; undo with `scripts/rollback.sh`.

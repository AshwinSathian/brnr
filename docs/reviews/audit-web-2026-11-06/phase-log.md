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

## Phase S — Session core rewrite (2026-11-07)

**Done**
- `brnr-web/src/chat/`: `state.ts` (pure reducer + selectors, vitest table), `session.ts` (`ChatSession` class: typed socket, hello/ack, decrypt queue, outbox, seat lock, timers; `subscribe`/`getSnapshot`; one-off events go to `onNotice`, CQ-9), `useChatSession.ts` (a 25-line `useSyncExternalStore` wrapper). The 1049-line `hooks/useChatSession.ts` is gone. `peerJoinedAt` and `lastErrorCode` left the state (CQ-9).
- COR-1: the client asks for the contact's bundle when it has no ok pin or something waits on it: on hello, on Presence online, and on the 60 s tick. Server waiters live until `chatEndsAt` (were 120 s); a bundle publish always answers a waiter; clients publish OTPs before the bundle so waiters get 4-DH.
- COR-2: sends read the session's own synchronous store.
- COR-3: an encrypt that throws → Not sent + Retry; a decrypt that throws → a `retrying` row ("Couldn't read this message. Trying again…") retried on the tick and on keys; any throw after the hello ack drops the socket, so Try again and the 5 s revive work.
- COR-4: recovery controls are kept (with their cmid) until acked and resent after the next hello or tick.
- COR-6: `HelloOk.otpCount` and a server relay at watermark−1 and 0 (`remainingOtpCount`) feed `refreshPrekeys(…, serverCount)`. A pinned chat no longer pops an OTP on every hello (safety number comes from the pin).
- COR-7: `PUT_MESSAGE` dedupes on `sender:clientMessageId` in `chat:{id}:sent` (each field expires with its message, `HPEXPIREAT`); a resend returns the first copy and isn't re-broadcast. A lost ack keeps the message "Sending…", forces a resync, and what didn't land is re-queued and resent with the same cmid. Delete while in flight deletes for both once the ack or the sync shows it landed.
- COR-5: every key-DB connection closes on `versionchange`; `forgetChat` marks the seat `forgotten` (secret cleared), waits for the delete (2 s, then `FORGET_BLOCKED`), deletes the seat last; the sweep finishes forgotten seats. Reads open with `create:false`, so a late read never recreates `brnr-e2ee-v2:<code>`.
- COR-8: live `Ended` and the `chatEndsAt` timer forget the chat. The sweep runs at boot, every 5 min and on tab return, judged on the seat's stored server skew, with a two-local-day ceiling.
- COR-9: view-once burns are persisted until the server acks; offline burns go after the next hello; a resync never shows them.
- COR-10: hidden ids (message ids and our hidden sends' cmids) live in the chat's IndexedDB (`local` key), not sessionStorage.
- COR-11: seat transactions resolve on commit; seat updates are one read-modify-write transaction; `NO_CHAT_IDENTITY` → `not_seated` and the stray seat is forgotten; the identity refusal goes through `stop()` (lock released).
- COR-12/CQ-18: reactions are one per person, optimistic, rolled back on failure; the reaction row is hidden while not connected.
- COR-13: `onLeave`/`onMessageBurn` ack `INTERNAL` on Redis errors; on boot, open session chats with no sockets start grace (`MARK_ABSENT` keeps an earlier stamp).
- SEC-7: `forgetOpenChat` clears `sessionStorage['brnr.chat']` and `history.state.usr` on wipe, leave, block, Ended and expiry.
- CQ-12/13/14/20: typed `ServerToClientEvents`/`ClientToServerEvents` in contracts; hello bundle built per connect; `DecryptedMessage`, duplicate `ConnectionStatus`, `onShareCode`, `preferencesStore.reset`, `formatSafetyEmojis`, the `normalizeChatCode` re-export and the device repo's push `token`/`wakeToken`/`getPushTarget` deleted; `clearTokens`/`TOAST_MIN_MS`/`ToastKind` un-exported; crash injection moved to a test subclass; `req` shared; ChatHeader's copied timer cleared on unmount.
- Carry-overs: jest's "worker failed to exit" was `RedisService.onModuleInit` running twice on a shared `useValue` instance (orphaned client); init is now idempotent, and the hello timeout is `unref`ed and the ping timer cleared. `nest start`/`start:dev` build into `brnr-api/dist-dev` (`tsconfig.dev.json`).
- Web `npm test` runs coverage with an 85 % line floor on `src/chat/**` (`@vitest/coverage-v8@5.0.5`).

**Deviations**
- COR-7 "Unknown" state: shown as the existing in-flight state with a new "Sending…" label until the resync settles it, not a separate status. The resync makes it short-lived, and a second state would only duplicate it.
- COR-1 server: waiters are kept until `chatEndsAt` and answered on any publish; the hello itself doesn't answer waiters (the post-hello publish does, a moment later).
- COR-6: no `wantOtp` request flag; the client simply stops requesting bundles it doesn't need, and the server tells the target its pool size.
- The client no longer fetches the peer bundle on every hello when a pin exists, so a key change (D9) is detected on the next fetch (a pending decrypt or `needBundle`), not at once. Decrypt and encrypt already refuse anything but the pinned device, and D1's `signPk` binding stops an honest server from serving new keys.
- Reactions are not persisted (plaintext at rest); they vanish after a reload like message text.
- `resetForTests` stays exported (test seam; tree-shaken from the build).
- Pre-existing bug fixed on the way: a sync message deleted before its decrypt finished came back (late upsert); synced and retried decrypts now only update existing rows.

**AC evidence**
- `npm run check:all` exit 0: API jest 118/118 (no worker-exit warning), web vitest 329/329, scripts 25/25, licenses ok.
- Coverage `src/chat/**`: lines 97.32 % (655/673); `state.ts` 100 %, `session.ts` 98.8 %.
- New jest: cmid dedupe + field expiry, Leave/burn INTERNAL, boot grace (and stamp kept), waiter TTL = chatEndsAt, 3-DH answer with an empty pool, low-pool relay at 4 then not at 3, `HelloOk.otpCount`.
- New vitest: adapter COR-5 ×3, COR-6, COR-8 ×3, COR-10, COR-11; 28 reducer cases; 55 session cases (one per COR item, notices, refusals, lock steal, timers).
- e2e on `serve` + serve.json copy on :4175, API :3200 as `brnr-test` db 15: mocked 89/89, `09-lifecycle` 10/10 (5.1 min), on the final build.
- Production: `/v1/health` → `{"status":"ok","build":"20261106T210910-941e36e","checks":{"redis":"ok"}}`; web `<meta name="brnr-build" content="20261106T210924-941e36e">`; `/` `no-cache` + HSTS + COOP + CSP; `/metrics` 404; `/assets/missing.js` 404; listeners 3000/4174/6380 on 127.0.0.1 only; PM2 brnr-api/brnr-web online.
- Two-browser smoke on https://brnr.ashwinsathian.com (390 light creator, 1440 dark joiner): a message written before the join arrived on join; both directions delivered; the joiner went offline and back and its next message arrived; header "Encrypted" with the safety emoji from the pin; no "Sending…" left; the only console error was the deliberate offline socket. Screenshots in `.playwright-mcp/phase-S/`.

**Review findings**
- Fixed (UI): in-flight messages invisible and not covered by the Back/unload warning; failed-hello toasts every 5 s; view-once re-queued after a drop and "can't wait for your contact to join" shown with a contact present; storage-error rows used the keys copy and never retried; reaction taps that silently failed offline; safety number missing while messages waited.
- Fixed (security): unbounded server skew kept chats on disk (two-local-day sweep ceiling; clamp later dropped, see below); `sent` hash unbounded in timed chats (`HPEXPIREAT`); low-pool relay on every pop; hidden-id cap 500 → 1000; single-process note on the boot pass.
- Fixed (correctness): control resends got new cmids and could be double-sent; one-day cap mixed local and server time; a reconnect while encrypting turned a send into Not sent; stale-run flags and a `persistLocal` before load; boot grace race with a hello; relay forwarded a client count.
- Fixed (re-review): the ±1 day skew clamp ended chats at once on a clock >1 day fast (dropped); `retrying` stuck after a crypto failure; view-once requeued when dropped mid-encrypt; `helloNotice` not reset; a finishing old run cleared the new run's flush flags; Back dialog copy now "may not be sent".
- Fixed (post-push automated security review): a deleted or burned message kept its `sent` field until expiry, so delete-and-resend could grow the hash past the 500 cap; the record now carries its `sentField` and `remove()` deletes it. API redeployed.
- Rejected: none. Accepted: key-change detection waits for a bundle fetch (above).

**Follow-ups**
- Owner: Cloudflare Browser Cache TTL overrides origin `no-cache` on `/sw.js` and `/robots.txt` (`max-age=14400` even on a MISS), so it never expires on its own: set "Respect Existing Headers"; then Lighthouse on `/`, `/start`, `/privacy` (Phase H carry-over, now Phase 8).
- Phase 3: `roomPhase` as a selector in `chat/state.ts`; the joined notice becomes a log row.
- Phase 5: "Sending…"/"Couldn't read…" semantics with the message-log rework (A11Y-5); shared message Menu (CQ-3); CQ-1 `useEffectEvent` in the bubble (onBurn is now stable).
- Phase 8: `scripts/server-setup.sh` step 12 pre-push hook; TO-6/TO-9.

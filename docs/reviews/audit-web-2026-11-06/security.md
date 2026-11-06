# BRNR security audit — 2026-11-06

Method: OWASP review workflow (entry points → sinks → triage), read-only. Code at `a8a66e8` (main). I checked the live origins with a few `curl` GETs/HEADs only. I also ran read-only `redis-cli` CONFIG/scan commands and `npm audit`.

Phase 3–8 items already in PLAN-web-loupe-remediation.md are not repeated here: report UI, the copy and Privacy-page text, view-once, Return list.

---

## SEC-1 — HIGH — One free burner can fill the shared Redis: the device `token` has no size limit
- **Where:** `brnr-contracts/src/rest/devices.dto.ts:32-35` (`@IsOptional() @IsString() @MinLength(1) token?: string`, no `MaxLength`). The write is `brnr-api/src/devices/repos/device.repo.ts:207,218` (`setJsonEx(key, 86_400, stored)`; key = `dev:<userId>:<deviceId>`). The route is `POST /v1/devices/register`, which only has the global throttle (120/min/IP, `cf-throttler.guard.ts:6`). `express.json({limit:'1mb'})` is set in `main.ts:18`.
- **Evidence:** the Redis config on the host: `maxmemory_human:0B`, `maxmemory_policy:noeviction`. The same Redis also holds another app's `bull:*` queues (`redis-cli --scan`: `bull:email`, `bull:system`, `bull:notification`).
- **Exploit:** call `POST /v1/auth/burner` (5/min/IP). Then loop `POST /v1/devices/register {deviceId: <new uuid>, platform:"web", token:"A"*1_000_000}`. Each call stores a new 1 MB key for 24 h, so one IP adds about 120 MB/min (about 7 GB/h). Nothing evicts it. Redis grows until the Mac swaps or the OOM killer acts. After that every BRNR write fails, and so do the other apps that share this Redis and this machine. The web client never sends `token`, so a limit breaks nothing.
- **Fix:** add `@MaxLength(4096)` to `token`. Better: reject `token` when `platform === web` (mobile is paused). Give BRNR its own Redis instance with `maxmemory` (e.g. 512mb) and `noeviction`, so BRNR fails alone. The phase log already lists maxmemory as an owner item; this finding is why it matters now. Add a per-burner limit on device registrations (e.g. 30/h).
- **Effort:** S (DTO) + S (Redis config).
- **Plan overlap:** none. maxmemory is listed as an owner note in phase-log.md:184 and was not acted on.

## SEC-2 — MEDIUM — Redis AOF and RDB keep "burned" chat data on disk for months
- **Where:** host Redis, `/opt/homebrew/var/db/redis`. BRNR has no Redis persistence config; it uses the shared Homebrew default.
- **Evidence:** `CONFIG GET appendonly` → `yes`; `save` → `3600 1 300 100 60 10000`; `requirepass` is empty. `appendonlydir/appendonly.aof.1.base.rdb` is dated **24 Jun**, and `appendonly.aof.1.incr.aof` is 24 MB and still growing. The AOF still contains 17 distinct `brnr:msg:*` keys, for example `brnr:msg:6db036ad184e:4c21568c-…`. That is a 12-hex code from before the Crockford cutover, so it is weeks old. It also has 385 `:nick` writes (plaintext nicknames) and 6,736 `:seats` writes (signPk, seat-secret hashes). Time Machine includes the folder (`tmutil isexcluded` → `[Included]`).
- **Failure scenario:** someone gets the disk, a backup, or local access (no Redis auth; any local process can read it). They get months of chat metadata: when chats happened, ciphertext, seat signing keys, nicknames, and burner refresh-token hashes. This contradicts SECURITY.md and the Privacy page: "Encrypted messages stay on our server … at most 24 hours", "Gone 10 minutes after…". Forward secrecy protects message content, but no deletion promise holds.
- **Fix:** run a BRNR-only Redis (`redis-server --port 6380 --save "" --appendonly no --maxmemory 512mb --maxmemory-policy noeviction --requirepass …`, bound to 127.0.0.1). A restart then loses chats. That fits a 24 h product: clients get `CHAT_NOT_FOUND`. If persistence must stay, schedule `BGREWRITEAOF` hourly and exclude the folder from Time Machine. Either way, delete the existing AOF/RDB copies of BRNR keys once. Add `server-setup.sh` steps.
- **Effort:** M.
- **Plan overlap:** none. MAINTENANCE.md:11 mentions AOF size only.

## SEC-3 — MEDIUM — `/metrics` is public and gives a live timing feed of all chat activity
- **Where:** `brnr-api/src/main.ts:92` (`exclude: [..., 'metrics']`) and `brnr-api/src/metrics/metrics.controller.ts`. No guard. The tunnel exposes it.
- **Evidence:** `curl https://brnr-api.ashwinsathian.com/metrics` → 200, with `brnr_messages_sent_total`, `brnr_chats_created_total`, `brnr_ws_connections_active`, `brnr_wipes_total`, `e2ee_opk_missing_total`, plus `brnr_seat_claim_total{result}`, `brnr_chat_end_total{reason}` and `brnr_report_items_total` once they have values, and process/heap stats. The throttle allows 120/min/IP, so 2 Hz polling is enough.
- **Exploit:** BRNR has very little traffic. An observer polls `/metrics` every 0.5 s and lines up each `messages_sent_total` +1, connection count, `chat_end{reason="wiped"}` or report with a suspect's network activity: their Wi-Fi, a seized phone's timeline, or timestamps in the other chat. That confirms who chatted, when, how much, and whether they wiped or reported. It undoes the metadata minimisation the product claims, and the observer needs no access at all.
- **Fix:** don't route it publicly. Return 404 unless `req.ip` is loopback **and** there is no `cf-connecting-ip` header (cloudflared requests always carry it). Or serve metrics on a second listener at `127.0.0.1:9464` that the tunnel doesn't map. Also delete the stale `'c/:chatId'` exclusion (the share-link module is gone).
- **Effort:** S.
- **Plan overlap:** none (the plan's Operations section adds more metrics and never says they must be private).

## SEC-4 — MEDIUM — The fallback Worker's daily cutoff lets anyone take BRNR (and Booklet) offline until midnight UTC
- **Where:** `infra/fallback-worker/src/index.js:278` (`const closed = count(env, ctx, now)`, which runs before anything else) and `:217` (`over: total >= limit * CUTOFF`). The counter is shared with Booklet's Durable Object (`wrangler.jsonc` `script_name: "booklet-fallback"`).
- **Exploit:** every request to either host, any path (including `/__brnr/status`), adds to one shared count of 100,000/day. About 95,000 cheap GETs, from anywhere and at any rate (about 1.1 req/s spread over the day, or a few minutes from a small botnet), switch the Worker into "daily-limit" mode. It then answers **every** BRNR and Booklet request with a 503 until 00:00 UTC. The origin's own limits never see this traffic. Without the cutoff, an exhausted free Workers quota would fail open to the origin. The cutoff turns that into fail-closed.
- **Fix:** fail open: when `closed`, call `fetch(request)` straight to the origin and skip the Worker logic, or remove the route so Cloudflare bypasses the Worker. Don't refuse service. Exclude `/__brnr/status` from the count, or answer it from the isolate cache. Add one free-tier Cloudflare WAF rate-limit rule per hostname so floods are dropped before Workers count them. Optionally keep separate counters for BRNR and Booklet.
- **Effort:** S–M.
- **Plan overlap:** none.

## SEC-5 — LOW — The OTP pool per seat is unbounded (about 720k entries a day per seat)
- **Where:** `brnr-api/src/chat/one-time-prekey.repo.ts:56-80` (an `rPush` per OTP, 24 h TTL, refreshed on each publish, never trimmed) and `chat.gateway.ts:935-937` (10 publishes/min × `ONE_TIME_PREKEYS_PUBLISH_MAX_COUNT` 50). The per-id `:id:<n>` markers aren't deleted on chat end either; they expire after 24 h.
- **Exploit:** a seated client publishes 500 fresh otpIds a minute: about 720k list entries plus 720k marker keys per seat per day (≈150 MB). With 200 chats/day/IP (`chats.service.ts` cap), one IP can add tens of GB a day. It compounds SEC-1 under `noeviction`.
- **Fix:** cap the pool in the publish path. Do `LLEN` and refuse or trim beyond 100 (the client batch is 20, watermark 5), in a small Lua script, and delete the markers in `deleteAll`.
- **Effort:** S.
- **Plan overlap:** none.

## SEC-6 — LOW — The in-memory `InMemoryBurnerUserRepo` grows forever and makes `/v1/auth/me` wrong after a restart
- **Where:** `brnr-api/src/auth/repos/burner-user.repo.ts:15` (a `Map` that is never pruned). It is filled at `auth.service.ts:38` and read only by `getMe` (`auth.service.ts:143-144`).
- **Failure:** each burner (5/min/IP; IPv6 grouped per /64, so a /48 gives 65k buckets) leaves an entry for the life of the process. Heap growth drives pm2 `max_memory_restart: 512M`. A restart drops every socket and in-process grace timer. After any restart, `/auth/me` returns 401 for valid tokens. The web app doesn't call it.
- **Fix:** delete the repo and `getMe`'s `exists` check (the JWT is the proof), or back it with the refresh-token key, which already has a TTL.
- **Effort:** S.
- **Plan overlap:** none.

## SEC-7 — LOW — Wipe, Leave and Block leave the chat code and message ids in sessionStorage and history
- **Where:** `brnr-web/src/hooks/useChatSession.ts:896,912,922` call only `forgetChat` (IndexedDB). `lib/openChat.ts:9` writes `sessionStorage['brnr.chat'] = <code>`. `useChatSession.ts:117-125` keeps `hiddenIdsKey(chatId)` (the key name contains the code, the value lists message ids). `history.state.chatId` and `/c` `state.code` keep the code in the session history.
- **Failure:** the user panic-wipes under duress and hands over the unlocked phone or browser. DevTools, or the Back button (history state is restored), shows the chat code and that a chat existed. The wipe dialog promises local erasure. The server chat is gone, so the residue proves only that a chat happened, not its content.
- **Fix:** add a `forgetChatLocal(chatId)` that also removes `brnr.chat` (if it matches) and `hiddenIdsKey(chatId)`, then `navigate('/', {replace:true, state:null})`. Call it from wipe, leave, block and refusal-forget. Consider `clearTokens()` on wipe too.
- **Effort:** S.
- **Plan overlap:** none (Phase 4's wipe dialogs cover UI/copy, not the residue).

## SEC-8 — LOW — The production web server (`serve`) is an unpinned global install outside the lockfile
- **Where:** `brnr-web/ecosystem.config.cjs:10` (`script: ${NODE_BIN}/serve`, i.e. `~/.nvm/versions/node/v24.19.0/bin/serve`, currently 14.2.6). It isn't in any `package.json` or in `package-lock.json`, and `scripts/server-setup.sh` doesn't install it.
- **Failure:** the process that serves every byte of the E2EE client (and its CSP/HSTS headers) sits outside `npm audit`, `npm audit signatures`, `ignore-scripts=true` and the lockfile integrity that SECURITY.md describes. Its version depends on whoever ran `npm i -g serve` last, with lifecycle scripts enabled in that global context. A rebuild of the box can pull a different version.
- **Fix:** add `"serve": "14.2.6"` (exact) to `brnr-web` dependencies and point the ecosystem at `node_modules/.bin/serve`. Then the lockfile, audit and the CI signature check cover it.
- **Effort:** S.
- **Plan overlap:** none.

## SEC-9 — LOW — Nicknames are unfiltered server-side text shown in the trust area of the header
- **Where:** `brnr-api/src/chat/dto.ts:312-315` (`@IsString() @MaxLength(24)`; any Unicode, including U+202E, line breaks and zero-width characters). Rendered at `brnr-web/src/components/chat/ChatHeader.tsx:115` (`· {peerNickname}`, right after the "Encrypted" status) and `MessageBubble.tsx:217`. The nickname isn't E2EE, so the server can set or change it too.
- **Exploit:** the peer, or a hostile server, sets the nickname to something like `Verified ✓` or `✓ Verified by you`. Once the Phase 4 chip lands, the header can show an apparent "Verified" next to an unverified chat. React escapes it, so this isn't XSS; it's spoofing of trust UI.
- **Fix:** on the server, reject characters in `\p{Cc}\p{Cf}` (bidi and zero-width) and line breaks. On the client, render nicknames in their own visually separate element with `dir="auto"`, never next to the verification chip, and with the label "says they're …". Or drop server nicknames (they're plaintext metadata anyway).
- **Effort:** S.
- **Plan overlap:** partial. Phase 4 builds the "Not verified"/"Verified by you" chip; this spoofing case isn't covered there.

## SEC-10 — LOW (defence in depth) — Header gaps: no COOP or Trusted Types on web; production CORS/WS allowlist includes http://localhost
- **Where:** `brnr-web/public/serve.json` (live headers confirmed by `curl -sI https://brnr.ashwinsathian.com/`: no `cross-origin-opener-policy`, no `require-trusted-types-for`, no `form-action`). `brnr-api/ecosystem.config.js:22-23` (`ALLOWED_ORIGIN` and `ALLOWED_WS_ORIGIN` include `http://localhost:4174,http://localhost:5173` in production; live: `Origin: http://localhost:5173` → `access-control-allow-origin: http://localhost:5173`).
- **Exploitability:** none shown. The app has no HTML sinks (no `dangerouslySetInnerHTML`/`innerHTML`/`eval` in `brnr-web/src`). Auth is a bearer token in JS, so a localhost page can't take the victim's token.
- **Fix:** add `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-origin`, and `require-trusted-types-for 'script'; trusted-types 'none'; form-action 'none'` to the CSP. Check first with `Content-Security-Policy-Report-Only`, because workbox-window may need a policy. Drop the localhost origins from the production ecosystem env; dev sets its own.
- **Effort:** S.
- **Plan overlap:** none.

---

## Checked and OK (no finding)
- **CF-Connecting-IP can't be spoofed through the edge.** I sent `CF-Connecting-IP: 9.9.9.9` and then `8.8.4.4` to `/metrics`; `x-ratelimit-remaining` kept counting down one bucket (119→118→117→116). `X-Forwarded-For` had no effect.
- **Loopback binding works.** `lsof`: API `127.0.0.1:3000`, web `127.0.0.1:4174`, Redis `127.0.0.1/::1:6379`. Tunnel ingress is `http://127.0.0.1:*`.
- **Web headers.** HSTS, `Referrer-Policy: no-referrer`, CSP `script-src 'self'`, `frame-ancestors 'none'`, XFO DENY and nosniff are all live. `serve -L` is set. API logs: 0 raw codes/chatIds (only `cid`). cloudflared logs: no paths.
- **No untrusted-HTML sinks in brnr-web.** Message text, nicknames and reactions render as React text. Reactions go into a `Map`.
- **Service worker.** API and socket.io are `NetworkOnly`. Only build assets are precached. No sourcemaps.
- **JWT.** Access and refresh secrets are distinct and 64 chars each. Each kind is verified with its own secret, so a token of one kind can't pass as the other. Swagger is off in production (`/v1/docs` → 404).
- **Gateway authz.** Every post-hello handler goes through `seated()` and binds `chatId` and `participantId` to the socket. A bundle publish must keep the seat's `signPk`. A message body is bound to the sender by `isAcceptableE2eeBody`. Delete and burn are owner-checked. The claim/rejoin/leave/end Lua is atomic and checks before it writes.
- **Supply chain.** `.npmrc ignore-scripts=true`. Every lockfile entry resolves from `registry.npmjs.org` with integrity; `brnr-e2ee@1.1.0` is pinned with sha512. `npm audit --workspaces`: 63 advisories (11 high), all in dev/mobile tooling (expo, jest, eslint, storybook). Prod trees: `multer@2.4.0` comes via `@nestjs/platform-express`, but there are no upload routes, so it's unreachable. `zod@4.6.5` is in brnr-api, which only parses env with it, so it's unreachable. Bumping both is housekeeping.

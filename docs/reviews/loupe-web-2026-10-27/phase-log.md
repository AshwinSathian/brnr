# Remediation phase log: BRNR web

One entry per phase, appended by that phase's session (see PLAN-web-loupe-remediation.md, Appendix D).

## Entry template
```
## Phase N — NAME (YYYY-MM-DD, commit <sha>)
**Done:** task list with ✓ / ✗
**Deviations:** what changed vs the plan, why, and the Decision Log rows updated
**AC evidence:** per AC, the command or test and its literal result
**Review findings:** fixed / rejected (with reason)
**Follow-ups:** items pushed to later phases (phase number)
**Production checks:** what was verified live after deploy
```

## Phase −1 — Planning (2026-10-27)
**Done:**
- ✓ loupe review (report.md, evidence.md, landscape.md);
- ✓ plan v1;
- ✓ three adversarial plan reviews (plan-review-*.md);
- ✓ plan v2 with decisions D1–D23.
**Deviations:** n/a
**Follow-ups:**
- Phase 0 must ship the per-IP throttler tracker **before or with** the ttl unit fix. The ttl fix alone makes every limit global.
- Phase 0 must repoint cloudflared at `127.0.0.1` in the same change that binds API and web to `127.0.0.1`.
- Evidence screenshots stay local in `.playwright-mcp/loupe/` (untracked).

## Phase 0 — Infra truth and hard stops (2026-10-27, commits on top of 75455d1)
**Done:**
- ✓ (S-N1) HTTP rate limits per real client IP: `CfThrottlerGuard` (`CF-Connecting-IP` trusted only from a loopback peer, IPv6 grouped by /64), shipped with the ttl seconds→ms fix (`app.module`, `auth.controller` ×2, availability). Report/block decorators were already in ms.
- ✓ WS rate limits in Redis (`common/ws-rate.ts`, INCR + PEXPIRE): connect 30/min/IP, hello 20/min/IP, other events per identity + IP; not evicted on disconnect.
- ✓ (S-N8/N9) HSTS + `Referrer-Policy: no-referrer`; API and `serve` bound to 127.0.0.1; tunnel repointed to 127.0.0.1 and restarted; `server-setup.sh` template and health checks updated.
- ✓ (#1, P-A7, P-A9) Session survival: `getFreshAccessToken()` single-flight with epoch expiry and 60 s margin; refresh 401 → new burner → device re-registered (registered flag keyed by userId); a fresh token per (re)connect; dead `reconnect` handler gone; `reconnectionAttempts: Infinity`, max delay 30 s; reconnect now on `online`/visible and Try again (backoff reset); 15 s fetch timeout. `api/auth.ts` folded into `api/client.ts`; `deviceName` no longer sent.
- ✓ (P-A2, D11) Wipe: ack → emit `ChatWiped` → disconnect room; nonce and `NONCE_REUSED` removed from contracts; idempotent (a retry acks ok and re-notifies the room). Client: `emitWithAck` with 8 s timeout, success on ack ok or `ChatWiped`; dialog shows "Wiping…" until settled; failure toast "Couldn't wipe the chat. Check your connection, then try again."
- ✓ (#16) Sound row and pref removed. ✓ (#15) 5 s auto-navigation removed; focus moves to "Enter chat →".
- ◐ (S-N5) Logs: chat codes replaced by `cid` = HMAC(per-process key)[0:10] in the pino formatter; `serve -L` (request lines carried codes); existing BRNR logs truncated and stale `~/.pm2/logs/brnr-api-*` removed. Retention: BRNR-only `scripts/brnr-logrotate.sh` + LaunchAgent `com.brnr.logrotate` (D24) instead of pm2-logrotate; install pending the owner (see Deviations).
- ✓ Docs: `DEVELOPMENT.md` "Live dist" (build = deploy, push = API dist rebuild, local test stack commands, production bind/tunnel/deploy order); `.loupe.md` (D21); `.gitignore` covers `dist-e2e`, `brnr-web/test-results/`, `brnr-web/playwright-report/`.
- Also: `${REDIS_KEY_PREFIX}reports:` instead of a hard-coded `brnr:` key (the test API must not write into production's namespace); `vite preview` locked to 127.0.0.1:4175 with no proxy (it inherited the dev proxy to the production API); docker-compose dev API sets `BIND_HOST=0.0.0.0`.

**Deviations:**
- No `app.set('trust proxy','loopback')`. The guard reads `CF-Connecting-IP` only when the TCP peer is loopback; trust proxy would let a client-supplied `X-Forwarded-For` steer `req.ip`. Component inventory updated. No Decision Log row affected.
- `CfThrottlerGuard.shouldSkip` for non-HTTP contexts. Found in review: `APP_GUARD` also runs on gateway handlers, where every socket tracks as `unknown`, so the ms fix would have created one service-wide bucket per WS event (reproduced: user B refused 5/5 after user A's 120 events; after the fix 0 refused). WS has its own Redis limits.
- pm2-logrotate replaced by a BRNR-only rotator (owner asked for an adversarial review and a decision; new Decision Log row D24). Against pm2-logrotate: global to the PM2 daemon (would delete `thoughts`/`booklet`/`readable` logs; `readable-mcp-err.log` alone is 290 MB); 3.0.0 installs into that daemon at runtime with `"pm2": "latest"` and `"pmx": "latest"` while it holds production env; blind to `cloudflared.err.log` (launchd-written, 5.9 MB since April). `newsyslog` needs root (no sudo here). Chosen: `scripts/brnr-logrotate.sh` (gzip copy + truncate in place, one copy, empty log drops its copy, 48 h backstop; `node --test scripts/brnr-logrotate.test.mjs` 2/2) run daily at 00:05 by LaunchAgent `com.brnr.logrotate`, installed by `scripts/server-setup.sh` from a copy in `~/.brnr`. The session was not permitted to install a LaunchAgent, so the one-time install is the owner's.
- Bind address env is `BIND_HOST` (default 127.0.0.1), not `HOST` (zsh sets `HOST`).
- Local test API runs on :3200, not :3100 (taken by `booklet-app`).
- No legacy-token migration for the new `brnr.web.auth` session key: no users, no shims (plan rule 4).

**AC evidence:**
- S-N1, jest `cf-throttler.guard.spec.ts` (5 tests): 5×201 then 429 for `CF-Connecting-IP: 1.1.1.1` after an 80 ms pause (fails with `ttl: 60`, verified by mutation), 201 for 2.2.2.2; non-loopback `req.ip` 9.9.9.9 with header 1.1.1.1 → tracker `9.9.9.9`; WS contexts skipped. Live on the test API: `1.1.1.1 #1-5: 201`, `#6: 429`, `2.2.2.2 #1: 201`.
- WS limits, jest (gateway spec): 21 hellos on 21 new sockets from one IP → 21st `hello_rate_limited`, other IP fine; 31st connect → `connect_rate_limited`; Redis error or hang → in-process fallback limits within 250 ms, hello timeout armed. Live, 21 sockets from `7.7.7.7` against real Redis: `1..20: DEVICE_NOT_REGISTERED` (empty hello), `21: RATE_LIMITED`; keys `brnr-e2e:ws_rate:chat:client_hello:7.7.7.7 21 pttl=56952`, `…ws:connect:7.7.7.7 21`.
- Headers and binding: `curl -sI https://brnr.ashwinsathian.com` → `HTTP/2 200`, `strict-transport-security: max-age=31536000; includeSubDomains`, `referrer-policy: no-referrer`. `lsof -nP -iTCP:3000 -sTCP:LISTEN` → `TCP 127.0.0.1:3000 (LISTEN)`; `:4174` → `TCP 127.0.0.1:4174 (LISTEN)`. `https://brnr-api.ashwinsathian.com/v1/health` → `{"status":"ok","checks":{"redis":"ok"}}`.
- Session survival: vitest `api/client.test.ts` (6): concurrent first calls → 1 `auth/burner` + 1 `devices/register`; concurrent near-expiry → 1 `auth/refresh`; refresh 401 → `auth/refresh, auth/burner, devices/register`; 503 keeps the session; server 401 → one refresh + retry. e2e `09-lifecycle` on the local stack (`JWT_ACCESS_TTL_SEC=60`): idle 3 min → offline 90 s → online → "Encrypted" within 10 s, messages both ways, reload → "Encrypted" within 10 s: `3 passed (4.6m)` (with both wipe specs).
- Wipe: jest order `['ack:{"ok":true}', 'emit:chat:wiped', 'disconnect']`; second wipe → `{ok:true}`, store wipe once, room told again. e2e: wiped screen in <2 s on both browsers; offline wipe → error toast, messages kept, peer not wiped.
- #16: `grep -rn soundEnabled brnr-web/src | wc -l` → `0`; e2e "has no Sound row". #15: e2e with `page.clock` → URL unchanged and card still shown after `runFor(60_000)`.
- S-N5: jest — a hello + disconnect through the real `AppLogger` writes `"cid":` and never `a1b2c3d4e5f6`. Test API log after the e2e runs: 24 `"cid":` lines, 0 raw codes. Production logs after truncation: 0 lines, 0 codes.
- Docs: `git check-ignore .playwright-mcp dist-e2e` → both printed.
- `npm run check:all` → exit 0 (e2ee verify; mobile 39; API 93; web 40; licences). Playwright chromium on the local stack: 101 passed, 1 skipped in the mocked run; `09-lifecycle` 3 passed when run on its own.

**Review findings:**
- Fixed: global throttler on WS events (critical; security + correctness reviewers both found it); Redis outage hang + hello timeout armed late; wipe retry not re-notifying the room; wipe metric counted on retries; double hello after a reconnect during a slow refresh, and a late failure touching a new effect; slow token outliving the socket leaving it dead; device re-registered every call without sessionStorage; `socket.connect()` a no-op during backoff (found by me); `vite preview` proxying to production on the LAN; no wipe progress (dialog closed for up to 8 s); no failure-path wipe test; focus lost after "Start a chat"; #15 test asserting `/` while the helper loads `/start`.
- Fixed after push (automated security review): WS limits failed open when Redis was slow or down, so a flood that stalls Redis would also lift the limits. They now fall back to an in-process fixed window with the same limits (`localRateHit`; jest: Redis rejecting → 31st connect still refused). A follow-up review found the fallback map unbounded under many live keys (rotating IPv6 /64s during an outage); it now has a hard cap of 50,000 entries, evicting the oldest to 90% (`ws-rate.spec.ts`).
- Rejected: legacy session-key migration (no shims, rule 4); changing the pre-push hook (the plan says it builds the API; documented instead).
- Deferred: listed under Follow-ups.

**Follow-ups:**
- (Phase 2) A refresh 401 mints a new burner with a new userId; the current hello's full check (`distinctUserIds.size >= 2 && !has(userId)`) then refuses the user's own chat with `CHAT_FULL`. Phase 2 removes userId from seat authorisation (D1, P-B2, P-C1); make sure the new hello never consults userId for seats.
- (Phase 2) Hello and connect limits are per IP only: everyone behind one carrier NAT or office IP shares 20 hellos and 30 connects a minute. Consider keying hello on IP + verified JWT `sub`, keeping connect per IP.
- (Phase 2) Codes still appear in request URLs (`/chat/<code>`, availability GET) until fragments land (D5).
- (Phase 1) Set `build.target` to the browser floor (Constraints) and record it in `DEVELOPMENT.md`; not assigned to any phase yet.
- (Phase 4) A wipe that times out and is then confirmed by a late `ChatWiped` can leave the failure toast beside the wiped screen; the D12 dialog rewrite should own this.
- (Phase 6) `docs/QUALITY.md`, `docs/beta-readiness.md` and `docs/design-system.md` still mention sounds.
- (Owner) Install the log-rotation LaunchAgent once (command in DEVELOPMENT.md / the Phase 0 hand-off), then `launchctl list | grep com.brnr.logrotate`.
- Process: run `09-lifecycle` on its own, a minute after the mocked specs — all local test traffic shares one IP's hello/connect budget (DEVELOPMENT.md).

**Production checks:**
- Deployed in order: contracts → API (`check:all` build, `pm2 restart brnr-api`) → tunnel repointed to 127.0.0.1 (`~/.cloudflared/config.yml`, backup `config.yml.bak-2026-10-27`) and `launchctl kickstart -k gui/$UID/com.brnr.cloudflared` → `npm -w brnr-web run build` → `pm2 delete brnr-web && pm2 start brnr-web/ecosystem.config.cjs && pm2 save`. `~/.brnr/brnr-status.sh` health URLs repointed to 127.0.0.1.
- `curl` header and `lsof` checks: as in AC evidence above (run against production after deploy). `POST /v1/auth/burner` through the tunnel → 201.
- Two-browser smoke against https://brnr.ashwinsathian.com (Playwright, 390 dark + 1440 light contexts): focus after "Start a chat" → "Enter chat →"; still on `/` 8 s later; both "Encrypted" at +11 s; message delivered; **20 min idle** (past the 15 min access-token lifetime) → both still "Encrypted", messages delivered both ways at +1211 s; wipe → wiped screen after 111 ms on both. 0 requests matched `/c/<code>` or `chats/<code>` in this flow (the code still sits in the `/chat/<code>` route and `?c=` link until Phase 2). `SMOKE OK`. Screenshots in `.playwright-mcp/phase-0/`.
- Production logs after the smoke: 9 `"cid"` lines, 0 raw chat codes in `brnr-api.out.log` and `brnr-web.out.log`.

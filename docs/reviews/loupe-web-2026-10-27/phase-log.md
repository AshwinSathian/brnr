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

## Phase 1 — UI foundation, tokens and primitives (2026-10-27, commits on top of 8eb0e28)
**Done:**
- ✓ Tokens: Appendix A written into `index.css` as `light-dark(LIGHT, DARK)` with `color-scheme`, plus `prefers-contrast: more` and `forced-colors` blocks. `--fg`, `--olive`, `--shadow-ember`, aliases, `.glass` and `.gradient-text` deleted. Reset fixed: no `outline:none` on inputs, no `:focus-visible` radius, no `overflow-x:hidden` on html/body, smooth scroll only under `prefers-reduced-motion: no-preference`. `index.html`: zero-specificity light-aware inline style and two `theme-color` metas with `media`. Theme default is now System; System removes `data-theme`, an explicit Light/Dark sets it and copies the computed page colour into both metas.
- ✓ Type: rem scale (`--text-xs` … `--text-display`), Plus Jakarta 400/600/800 only, `@fontsource/jetbrains-mono` 5.3.0 `latin-500` as `--font-mono` (`.mono` turns ligatures off), `.num` tabular. Every inline `fontSize` and `textTransform` in `src` is gone, not only in touched files.
- ✓ `src/ui.css`: classes for every state (buttons, icon buttons, menu, dialog, toast, toggle, radio chips, field, banner, header, bubbles, composer, Start, Settings, Report, Privacy). All 14 hover hacks deleted. Logical properties only; `:dir(rtl) .icon-dir` mirrors the back arrow, send and arrows. 12 inline `style` blocks remain, mostly in the segmented code input Phase 5 deletes.
- ✓ Primitives in `components/ui/`: `Button` (primary/secondary/text/danger, `aria-busy` + `aria-disabled` loading that keeps focus, min 2.75rem, wraps, spinner after 1 s); `Dialog` (native `showModal()`, `cancel` → `onClose`, backdrop click only when the press started on the backdrop, centred ≥40rem / bottom sheet below, drawer variant, `data-autofocus`, focus back to the opener or `returnFocus`, re-shows itself if the parent refuses a native close); `Menu` (`popover="auto"`, `popoverTarget` trigger, `placeMenu` positioning with flip and clamp, hides on scroll/resize, roving focus with arrows/Home/End mirrored in RTL, Tab/Escape return focus, swallows the one click light dismiss would let through); `Toast` (one `role=status` container below the header, ≥5 s, pauses on hover/focus, 32px close); `Toggle` (`input role=switch` stretched over the track, sibling focus ring, forced-colours rules); `RadioGroup` (fieldset + legend, visible native radios, `accent-color`). `Modal` and `useFocusTrap` deleted.
- ✓ Adopted: header ⋮ and the message context menu are `Menu` (the message menu is one menu: 5 reactions + Copy text + Delete/Report after a separator); every dialog is `Dialog`; Settings is a `Dialog` drawer with a Theme `RadioGroup` (System first); Start's timer and Report's categories are `RadioGroup`s; Composer send/view-once/counter on classes ("N left" at ≤20).
- ✓ Deletions: `AmbientBackground` + all listed keyframes, `OnboardingPage` + `onboardingCompleted`, `tests/e2e/01-onboarding.spec.ts`, quick replies, `public/sw.js` (dead: vite-plugin-pwa writes `dist/sw.js` over it), Reset onboarding, Settings "Report a concern". First visit lands on Start.
- ✓ `build.target` = `chrome123, edge123, safari17.5, firefox125`; recorded in `DEVELOPMENT.md` ("Web browser floor"). Carry-over "Enter chat →" contrast fixed (primary Button, on-accent text; arrow is an icon now).
- Also (found in manual verification, Phase 0 code): **reconnect storm**. When the server drops a fresh connection (e.g. `connect_rate_limited`) or a token fetch fails on an old connection, `revive()` reconnected at once; each connect refreshes the token, so a refusing server got connect + `auth/refresh` as fast as the network allowed. Now waits 5 s (`RETRY_AFTER_DROP_MS`). Measured with the per-IP connect budget exhausted and 1 s tokens: **794** refresh + 794 connects in 15 s before, **3** after.

**Deviations:**
- Pulled forward from later phases because Phase 1 touched the code anyway: the message menu as one `Menu` (Phase 4/5 adds the keyboard trigger), Start's timer `RadioGroup` (Phase 5), the chat code shown as `XXXX XXXX XXXX` (no " · ", a Phase 7 tell), Info/Flame/MessageSquare/KeyRound icons instead of ⓘ/🔥/💬/🔑 in the header and burn explainer.
- `fieldset role="radiogroup"`: valid ARIA on fieldset and announced as a radio group (UI reviewer suggested dropping it; rejected).
- New tokens beyond Appendix A: `--edge` (border that forced colours turn transparent on floating surfaces), `--shadow-color` (light-dark shadow), `--hit` (2.75rem), and a `.body-text` class (paragraphs are primary text; `.helper` is one-line meta).
- A theme pinned against the OS still paints the OS colour until the CSS loads: CSP `script-src 'self'` bars an inline pre-paint script and an extra blocking script isn't worth it. Fresh profiles (System) paint correctly.
- No Decision Log row changed.

**AC evidence:**
- Tokens: vitest `src/styles/contrast.test.ts` — 168 pairs (dark, light, dark more-contrast, light more-contrast; text 4.5, non-text 3, tints composited) + 4 hygiene checks, all pass. Mutation: v1 muted `#7A6055`/`#8C6255` → `15 failed | 153 passed`.
- First paint: e2e `10-ui-foundation` — JS blocked, fresh `colorScheme:'light'` profile → body `rgb(250, 245, 242)`, `#root` empty; dark → `rgb(13, 11, 10)`. Explicit Light on a dark OS → body and both metas `rgb(250, 245, 242)`; back to System → `rgb(13, 11, 10)`.
- Type: e2e at root 32px → `{ message: "32px", input: "32px", meta: "24px" }`. `grep -rnE 'fontSize: ?[0-9]|textTransform' brnr-web/src | wc -l` → `0`.
- ui.css: `grep -rn "onMouseEnter\|onMouseLeave\|onMouseDown" brnr-web/src | wc -l` → `0`; `grep -rnE "margin-left|margin-right|padding-left|padding-right|[^-]left:|[^-]right:" brnr-web/src/ui.css | wc -l` → `0`.
- Primitives (e2e `10-ui-foundation`, chromium 17/17, webkit 15/15): Menu arrows/End/wrap/Home, Escape → `More options` focused and `aria-expanded="false"`; destructive items after the separator `["menuitem:Block chat","menuitem:Wipe chat"]`; outside tap closes without opening Leave; trigger toggles closed; Settings opened from a menu item, Escape → `More options` focused; Block dialog focuses `Cancel` and Tab stays inside (Chromium); backdrop click closes; exactly 1 `role=switch`, named "Read receipts", Space toggles, hit area ≥44px; under `forcedColors:'active'` 4 radios visible (width > 10px) and the focus outline is solid. vitest `placeMenu` 6/6.
- Deletions: `grep -rnE "AmbientBackground|OnboardingPage|onboardingCompleted|useFocusTrap|emberGlow|shimmer|scaleIn|statusPulse|bubbleIn|page-enter|wipeFlash|expandPulse|QUICK_PHRASES|Reset onboarding|Report a concern|gradient-text|var\(--fg\)" brnr-web/src` → only the hygiene test's own list. e2e: first visit (no prefs) → "Start a chat", 0 onboarding strings; no quick-reply buttons.
- `npm run check:all` → exit 0 (mobile 39, API 95, web 214, licences clean). Playwright chromium on the local stack: mocked `106 passed`; `09-lifecycle` alone a minute later `3 passed (4.6m)`.
- measure-runner (loupe), local and production Start: 12/12 combinations `contrast fail 0 unmeasurable 0`; only under-24 targets are the 18px native radios inside 44px label chips (`spacingOk: true`). Chat page (local): 0 fails, 0 under-24 (unmeasurables were the offline banner under a toast while the test API rate-limited).
- Manual, two contexts (390 dark + 1440 light) on the local stack: both "Encrypted", messages both ways, sent bubbles `rgb(154, 49, 25)/rgb(245, 237, 232)` dark and `rgb(168, 54, 27)/rgb(255, 255, 255)` light, right-click menu stays open after release, reaction lands, Settings from ⋮ returns focus to ⋮. Screenshots in `.playwright-mcp/phase-1/`.

**Review findings:**
- Fixed (correctness): long-press and macOS right-click menus closed on release (popover shown while a button is down is light-dismissed); now opens after `pointerup`/`pointercancel`. Toasts paused forever after closing a focused toast in Firefox/WebKit. `returnFocus` beat a still-usable opener. Drag from a field to the backdrop closed the dialog. Native close of a refused dialog (wipe in flight) desynced state. Click-swallow could eat a keyboard click (now pointer-only, cleared on cancel) and registered per-bubble document listeners (now only while open). Menu focus fallback no longer refocuses text fields (touch keyboard).
- Fixed (security): long-press release could land on "Delete for both" (same root cause, fixed by opening after release); light dismiss let the dismissing tap hit Send/Leave/Share (swallowed now, like the old overlay).
- Fixed (UI): Start wordmark clipped off-screen (`flex-shrink:0`, `safe center`, room for the gear); header and composer broke at 200% text (header grows and wraps, `min-inline-size:0`); muted body paragraphs → `.body-text`; separators invisible in forced colours; accent outside the allowlist (checked chip, success toast icon); hover on the non-interactive TTL chip; RTL arrows; light-mode shadow; WebKit ignored the toggle input's stretch (explicit size).
- Rejected: dropping `role="radiogroup"` (valid, better semantics); inline pre-paint theme script (CSP).
- Deferred: see Follow-ups.

**Follow-ups:**
- (Phase 3) Header at 200% text still crowds the code at 390 (wraps, but Info/Share should move into ⋮ in the redesign); emoji chips push the status to a third line, so toasts can touch it.
- (Phase 4) The two-step wipe is still one button pressed twice (a fast double click skips step 2), and Cancel is `disabled` while wiping; the D12 single-dialog rewrite owns both.
- (Phase 5) The message menu has no keyboard trigger and Escape leaves focus on `<body>` (the bubble can't take focus); the "Message actions" button fixes both. Toasts fired while a dialog is open are inert and never announced (Appendix C "no toasts while open"); show status inline in dialogs. The segmented code input still has inline styles.
- (Phase 6) Copy is unchanged on purpose ("This session", "Tap to copy", "Them", etc.).
- (Phase 7) Dialog exit motion (120ms `--ease-in`) not done.
- Carry-overs from Phase 0 still open: Phase 2 hello must never use userId for seats; hello/connect limits per IP only; codes in URLs until D5; Phase 4 late `ChatWiped` toast; Phase 6 sound mentions in docs.

**Production checks:**
- Deployed web only (`npm -w brnr-web run build`); contracts and API unchanged (no restart). `curl -sI https://brnr.ashwinsathian.com` → `HTTP/2 200`, `strict-transport-security: max-age=31536000; includeSubDomains`, `referrer-policy: no-referrer`; served HTML has both `theme-color` metas with `media`. `lsof` → `127.0.0.1:4174`, `127.0.0.1:3000`.
- Two-browser smoke on https://brnr.ashwinsathian.com (390 dark + 1440 light): page colours `rgb(13, 11, 10)` / `rgb(250, 245, 242)`; "Enter chat" focused, `rgb(13, 11, 10)` on `rgb(255, 92, 58)`; both "Encrypted" in 869 ms; messages both ways; right-click message menu open; Escape → `More options`; wipe dialog focuses `Cancel`; wiped on both in 57 ms; 0 request URLs carry the code outside the `/chat/<code>` route and `?c=` link (Phase 2).
- measure-runner on production Start: 0 contrast fails in all 12 combinations.

## Phase 2 — Server core and per-chat identity (2026-10-27, commits on top of 4eeb118)
**Done:**
- ✓ Contracts: acked `ClientHello {chatId, intent, seatSecret, e2eeDeviceBundle, e2eeProtocol}` → `HelloOk {self, roster, sync{ids, messages, serverNow}, chatTtl, chatEndsAt}` | `HelloRefusal {code, reason?, by?}`; events `Leave`, `Presence`, `ParticipantLeft`, `Ended`, `SeatMoved`; `ServerHello`, `ChatWiped`, `ReportConcern`/`ReportAck` deleted; envelopes carry server `createdAt` + `expiresAt` (no `ttlSec`, no client `createdAt`); REST `CreateChat`, `ChatAvailability` (POST body), `BlockChat {code, seatSecret}`, `ReportRequest {code, seatSecret, category, items: ReportDisclosureItem[]}`; Crockford `CHAT_ID_REGEX` + `normalizeChatCode`; `deviceName` gone. `receiveMessage` also returns the `messageKey` (for disclosures).
- ✓ Redis: `chat:{id}:record` HASH, `chat:{id}:seats` HASH, `chat:{id}:nick`, `brnr:grace` ZSET. Lua (`chat/lua.ts`): `CREATE_CHAT`, `CLAIM_SEAT`, `TOUCH`, `MARK_ABSENT`, `END_CHAT` (also end-if-absent via expected `absentSince`), `LEAVE_SEAT`, `PUT_MESSAGE` (refuses unless open; prunes expired ids; 500-message cap). `seats.repo.ts` owns them; `chat-record.repo.ts` and `chat-roster.repo.ts` deleted.
- ✓ `POST /v1/chats` (code via SET-NX semantics, seat 1, device registered for the caller: D23; 10/min + 200/day per IP) and `POST /v1/chats/availability` (`not_found|waiting|unavailable`; 30/min; 20 `not_found`/h per IP, counted atomically).
- ✓ Hello rewrite: checks before writes; refusals keep the socket (hello timeout drops it); `NOT_READY` for pre-hello events; `ParticipantJoined` only on `CLAIMED`, presence on 0↔1; `seat_moved` to an older socket; `CLIENT_OUTDATED`; seats never consult userId.
- ✓ Messages: server time, `expiresAt = min(now+ttl, chatEndsAt)`, sync = all live ids + newest 200; send acked; tombstone storage deleted (ids are authoritative).
- ✓ End/Leave/grace/block: `endChat` deletes seats, nicknames, messages, prekeys, OTP pools and waiters, keeps the record to `chatEndsAt + 24h`; Leave acked before disconnect, seat `left`, all left → end; grace timer + 60 s sweep (`ponytail:` single-process note on `PresenceRegistry`); block by seat secret → `endChat(frozen)`; bundles only for active seats.
- ✓ (D14) Verified reports: stored envelope + `canonicalJson` match + `verifyReportDisclosureItem` + other seat → `verified`; seat required (403).
- ✓ Devices: no `deviceName`, 24 h record TTL; `share-link` and `push` deleted (push woke mobile from the roster; mobile is out of scope).
- ✓ (D3) Web per-chat identity: one IndexedDB database per chat + `brnr-seats`; `ensureSeat` under a Web Lock; `forgetChat`, `closeSeat` (D9), `sweepEndedChats` at boot; `dropSessionsOfClosedChats`, `holdChat`, global identity, `acknowledgePeerIdentityChange` deleted; device registration moved from boot to per-chat `tokenForDevice`.
- ✓ Web hook rewrite: acked hello with one UNAUTHENTICATED/DEVICE_NOT_REGISTERED retry, `ready` gating, pre-ack room events buffered and replayed after the merge, `mergeSync`, server-skew expiry timer + end at `chatEndsAt`, send acks (Retry/Delete), pre-join queue (D8: serial flush, cap 20, no view once, discard on key change, `beforeunload`, back-arrow confirm), unreadable collapse row, view once (D13), nickname from the ack, Web Lock "open in another tab / Use it here", `seat_moved`, 5 s `RETRY_AFTER_DROP_MS` kept.
- ✓ Routes: `/c#code` JoinPage (fragment → `/c`, no network before the tap), `/chat` (code in history state + sessionStorage), `ChatRefusal` (h1 focused), Start create → POST → `/chat` (replace), Start join → normalise → availability → claim; `?c=`, `/c/:id`, `/chat/:id` gone; local blocklist (`state/blockedChats`) deleted (the server's ended record covers it).
- ✓ Docs: SECURITY.md (OQ1/OQ4/OQ5 superseded for web, seats, per-chat identity, codes, reports, wipe), DEVELOPMENT.md (`SESSION_GRACE_SEC=5`, per-context IPs in 09, real-Redis jest), MAINTENANCE.md (env, grace, single instance).

**Deviations:**
- D3 storage: a database per chat (`brnr-e2ee-v2:<chatId>`) instead of `identity:<chatId>`/`spk:<chatId>:*` keys in one store; the library's PrekeyStore lists SPKs/OTPs per store. No `pending` rename: the creator's identity is made in memory and saved when `POST /v1/chats` answers. Decision Log D3 annotated.
- Lua lives in `chat/lua.ts` strings, not `.lua` files (nest build doesn't copy assets). One `END_CHAT` script covers end and end-if-absent.
- `SyncPayload` has no `wiped`: an ended chat refuses the hello, and `chat:ended` replaces `ChatWiped` and the `CHAT_FROZEN` error. messageMerge's "wiped clears" case became "empty ids drops every delivered message".
- A client `createdAt` (the "1990" AC) is refused with `BAD_PAYLOAD` by whitelist validation rather than ignored; nothing it sends sets time.
- Hello limits: 120/min per IP before auth plus 20/min per IP + verified burner (carrier NAT, Phase 0 carry-over), not 20/min per IP; hello `CHAT_NOT_FOUND` has its own 20/h per-IP miss budget, checked before the lookup. Added (security review): sends 60/min per IP across chats, 500 live messages per chat.
- Push module deleted (mobile-only, depended on the deleted roster). brnr-mobile removed from the root `test`/`lint`/`typecheck`/`verify` scripts: it no longer compiles against the new wire, and it is out of scope (no compat).
- Phase 0 #15 ("stays on / 60 s after Start a chat") superseded: Start now creates the chat and opens `/chat`.
- Reports: only the contact's messages decrypted in this tab are included (own messages have no message key to disclose). Phase 4 owns the report UI.
- `JWT_REFRESH_TTL_SEC` default 30 d → 24 h (plan Infrastructure).
- Appendix B: added the `absent` reason line "You were both away for 10 minutes." and the blocked end screens.

**AC evidence:**
- Contracts: `npm run build:contracts` ok; API and web `tsc --noEmit` clean; vitest `lib.test.ts` — `normalizeChatCode("O1Lo-ab cd·EF23")` → `"0110abcdef23"`, a pasted `…/c#a1b2c3d4e5f6` → code, `u` rejected.
- Seats (jest, real Redis, `seats.repo.spec.ts` 13): 10 concurrent claims → `{ CLAIMED: 1, FULL: 9 }`; right secret + other signPk → `SEAT_MISMATCH`; existing participant without its secret → `NOT_SEATED`, seat unchanged; left seat + new claimer → `FULL`; `frozen` after 100 interleaved touch/markAbsent/end writes; `rejoin` never takes a free seat.
- Create/availability (jest + supertest, `chats.controller.spec.ts` 9): 201 with a Crockford code and device registered; 11th in a minute → 429 (other IP 201); 21st `not_found` in an hour → 429; `unavailable` for full and wiped; bad code → 400.
- Hello (jest, `chat.gateway.spec.ts` 41): unknown code → `CHAT_NOT_FOUND` and 0 keys with that code; ended → `CHAT_ENDED{reason:"wiped", by}`; rejoin emits `Presence`, `ParticipantJoined` stays 1; a new burner rejoins (no `CHAT_FULL`); send before hello → `NOT_READY`, socket kept; socket gone mid-hello → no presence entry.
- Messages (jest, `message-store.service.spec.ts` 8 + gateway): 120 messages → 120 ids, 120 messages; 230 → 230 ids, newest 200; client `createdAt` 1990 → `BAD_PAYLOAD`, nothing stored; `expiresAt ≤ chatEndsAt`; expired ids pruned on the next store.
- End/Leave/grace (jest): session chat, both gone, back at 599 s → ok with 1 id; 601 s → `CHAT_ENDED{absent}`, 0 ids; overdue + no timer → sweep ends it; two Leaves → ended `left`, first tells the other seat; bundle for a left seat → `found:false`; wipe order `['ack:{"ok":true}', 'emit:chat:ended', 'disconnect']`, second wipe acks ok.
- Reports (jest): the other seat's message → `verified:true`; altered plaintext → `false`; own → `senderSeat:"self"`, `false`; no seat → 403.
- Devices: `grep -rn deviceName brnr-web/src | wc -l` → `0`; `ls brnr-api/src/share-link` → no such directory; API jest 104/104.
- Per-chat identity (vitest, fake-indexeddb, `adapter.test.ts`): two chats → different deviceId, signPk, boxPk, pins and sessions; `forgetChat(a)` leaves b (deviceId and pin intact); sweep past `chatEndsAt` → 0 seats, `NO_CHAT_IDENTITY`; server `chatEndsAt` clamped to a day; `refusalForgetsChat({not_found}, "rejoin")` → false (pin kept).
- Web lifecycle (vitest): messageMerge 8 cases (pending/failed/queued kept, absent-from-ids dropped, empty ids, clientMessageId dedupe incl. spoof, plaintext kept, server order); queue (only ok pin, serial with in-flight 1, cap 20, view once refused, discard → Not sent); view once (no start while `plaintext===null`, hidden, <50% visible). Web vitest 236/236.
- e2e `09-lifecycle.spec.ts` (local stack, `JWT_ACCESS_TTL_SEC=60`, `SESSION_GRACE_SEC=5`): 10/10 — create → join → both ways, tab closed and reopened → "Encrypted", sends; two tabs → 1 composer, "Use it here" → other tab "Moved to another tab."; third person → "This chat already has two people." focused, 0 composers; typo → "No chat with that code…", an unopened `/c#code` leaves the seat (later claim succeeds); 3 queued → arrive in order after 20 s; delete while offline → gone after reconnect; session grace 5 s → "This chat burned."; wipe → "You wiped this chat"/"Your contact wiped this chat" < 2 s; offline wipe keeps the chat; token expiry 3 min + offline 90 s + reload → "Encrypted" (4.5 min). Every test audits request URLs (fragment stripped) and final page URLs: 0 contain the code.
- Mocked e2e (chromium): 89 passed, 10 skipped (local-stack specs).
- `npm run check:all` → exit 0 (API 104, web 236, licences).
- Manual (Playwright MCP, local stack; 390 dark creator + 1440 light joiner + 390 light third): creator URL `/chat`; queued "Sends when they join" delivered after the tap; third person `H1:This chat already has two people.` focused, 0 composers; second tab "This chat is open in another tab.", 1 composer across tabs; request URLs containing the code: `[]`. Screenshots `.playwright-mcp/phase-2/`.

**Review findings:**
- Fixed (correctness): phantom presence from a socket that left mid-hello (blocked session-chat grace forever); two concurrent hellos kicking each other; pre-ack room events undone by the sync (now buffered, including presence/joined/left); messages typed during a flush stuck queued; nothing ended the chat at `chatEndsAt` for connected clients; hook stalled after a server drop mid-hello; prekey/OTP/nickname writes recreating keys after an end; waiter keys left; sweep ending a freshly re-absent chat; Web Lock held after a refusal; collapse row counting still-decrypting and later-decrypted messages; flaky sweep test.
- Fixed (security): Redis fill (per-IP send limit + per-chat cap, expired ids pruned so the cap isn't hit by old messages); key swap via prekey publish (bundle signPk must equal the seat's); server-set `chatEndsAt` clamped on web; hello as a code-guessing oracle (miss budget checked before the lookup); device ids in register/revoke logs; per-tab burner linkability documented; redactor gap noted (`ponytail:`).
- Fixed (UI/copy): view once renamed with Appendix B copy and off until the contact is here; queued/failed metas with reasons; Retry re-applies queue rules; focus after Retry/Delete; back with a queue confirms; EmptyState share card only while waiting and copies the link; placeholder only once connected; JoinPage h1 + error; Start error live regions and `aria-invalid`; session TTL description; "Use it here" on the moved screen.
- Rejected / deferred: `isOpen` check + write is not one Lua call (ms window, keys TTL-bounded); hello and availability keep separate 20/h miss budgets; flush stops at the first failure even if more was queued meanwhile (next send or reconnect flushes); disabled view-once `title` hint (the waiting placeholder explains); Redis `maxmemory` is 0 on this shared server (owner).

**Follow-ups:**
- (Phase 3) CodeCard pinned while waiting — today the share card shows only while the log is empty; the waiting placeholder wraps to two lines at 390; header "Connected" until keys arrive; status still a dot.
- (Phase 4) Block now ends the chat and deletes messages: the Appendix B block copy "Messages still burn on their timer" is no longer true. Leave is wired in the hook (`leaveChat`) but not in the UI. Report preview has only the contact's messages; own messages can't be disclosed (no message key). Wipe dialog still two-step.
- (Phase 5) After Delete with the composer disabled, focus falls to body; message log semantics.
- (Phase 6) Copy: "This session" label; the `absent` line added to Appendix B.
- (Owner) Redis has no `maxmemory` (shared with other apps): consider a limit with `noeviction`.
- Carry-overs still open: log-rotation LaunchAgent install (owner); Phase 7 dialog exit motion.

**Production checks:**
- Deployed in order: contracts (`check:all` build) → API (`check:all` built `brnr-api/dist`; old-format BRNR chat keys deleted from production Redis first — `brnr:chat:*` 7, `brnr:msg:*` 1, `brnr:otp:*` 231, `brnr:roster*` 17, `brnr:panic_nonce*` 1; no users, no migration — then `pm2 restart brnr-api`) → `npm -w brnr-web run build`. `/v1/health` → `{"status":"ok","checks":{"redis":"ok"}}`.
- `curl -sI https://brnr.ashwinsathian.com` → `HTTP/2 200`, `strict-transport-security: max-age=31536000; includeSubDomains`, `referrer-policy: no-referrer`. `lsof` → `127.0.0.1:3000`, `127.0.0.1:4174`. Unauthenticated `POST /v1/chats/availability` → 401.
- Two-browser smoke on https://brnr.ashwinsathian.com (390 dark creator, 1440 light joiner, 390 light third person): creator queued a message before the join → delivered after the tap; both "Encrypted" 4.6 s after "Start a chat"; reply delivered; third person → "This chat already has two people.", 0 composers; wipe → "You wiped this chat" / "Your contact wiped this chat" in 208 ms. All page URLs `/chat`; 0 of 157 request URLs contained the code. Screenshots `.playwright-mcp/phase-2/prod-*`.
- Production API log after the smoke: `cid` fields only, 0 raw 12-char codes, no errors.

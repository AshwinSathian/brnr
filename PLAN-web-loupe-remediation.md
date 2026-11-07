# RFC: BRNR web — loupe remediation (v2, adversarially reviewed)
> **Superseded (2026-11-06):** open Phases 3–8 now live in `PLAN-web-audit-2026-11.md`. Decisions, appendices and Appendix D still apply.
> Status: APPROVED FOR EXECUTION. All open questions are resolved; see the Decision Log.
> Scale: Epic
> Target start: 2026-10-28
> Created: 2026-10-27 (v1); revised 2026-10-27 (v2)
> Author: Ashwin Sathian
>
> **Sources**
> - The review is [docs/reviews/loupe-web-2026-10-27/report.md](docs/reviews/loupe-web-2026-10-27/report.md). `#N` refers to its findings.
> - v1 was attacked by three independent reviews: protocol/lifecycle, UI components and tokens, and security/decisions. Their verified notes are in `docs/reviews/loupe-web-2026-10-27/plan-review-{protocol,security,ui}.md`. Tags like `P-A3` (protocol), `S-N2` (security) and `U-§3` (UI) point there.
> - Every load-bearing claim below was re-verified against code or live headers by the main thread.
>
> **Scope:** `brnr-web`, `brnr-api` and `brnr-contracts` only. **`brnr-mobile` is out of scope:** no compatibility, no parity, no rows.
> **Working mode:** directly on `main`, with the existing build setup. There are no active users, so there are **no migrations and no compat shims**. Old wire fields are deleted outright.

---

## 🎯 Goals

**The problem, as verified live in two to four browsers.** The web client fails normal use:
- After about 15 minutes a chat can't reconnect (#1).
- Reopening your own tab locks you out (#2).
- Messages disappear: pre-join (#3), on a wifi blip (#4), and on reload (#25).
- Primary text contrast is 3.07:1 (#5).
- The safety-emoji check can be ground by a man in the middle (#17).

**The v2 reviews then found deeper defects:**
- Rate limits are keyed on the tunnel's loopback IP, so the planned ttl fix would make them **global** (S-N1, verified).
- Reports can be fabricated (S-N2, verified).
- The wipe ack never reaches the client (P-A2, verified).
- Sync returns the *oldest* 50 messages (P-A5).
- Seat assignment is racy (P-A3).
- One device identity links a person across "burner" chats (S-N3).
- There's no HSTS on the web origin, and the API listens on all interfaces (S-N8/N9, verified).

**Success**, each item checked by a named test or command:

1. **Lifecycle.** Two browsers create, join, close and reopen tabs, go offline for 3 min, wait 20 min (token expiry), reload, and keep chatting. They never hit a dead "Disconnected" state and never see a refusal as a returning participant. Test: `tests/e2e/09-lifecycle.spec.ts`, against the local stack with short TTLs.
2. **No silent loss.** No message leaves a screen unless a wipe, a delete, view-once or `expiresAt` caused it. Pre-join messages reach the first joiner in order. Test: `vitest messageMerge` plus the e2e queue and offline cases.
3. **Accessibility.**
   - `measure-runner.js` at 320/390/1440 × light/dark, on the state list in Phase 6, shows 0 text-contrast fails and 0 `under24` targets with `spacingOk:false`.
   - axe finds 0 violations on Start, Join, Chat and dialogs.
   - `src/styles/contrast.test.ts` passes every pair in the token table, in dark, light and more-contrast.
4. **Honesty.**
   - Every string in the copy inventory (Appendix B) matches code behaviour.
   - Grep finds 0 hits for `"Ever."`, `"throws it away"`, `"from both devices"` and `"Connected"` in `brnr-web/src`.
   - The chat code never appears in any HTTP request URL or in `location.href` after load (Playwright request log).
5. **Security.**
   - Rate limits are per real client IP (jest with two `CF-Connecting-IP` values).
   - Reports are verified against the stored ciphertext (jest).
   - Seats can't be taken by a code holder or a second tab (jest + e2e).
   - Each chat uses its own device identity (vitest: two chats → two `deviceId`s and two `signPk`s).
6. **Identity.** The Ash & Ember tell greps (Phase 7) all return 0. Sent bubbles carry `data-step`, and the burn moment ships.

## 📘 Background

### Owner decisions (2026-10-27), carried from v1
1. A participant can rejoin from the same browser.
2. Chat codes are generated only. Join never creates a chat.
3. Messages written before the contact joins are queued and sent automatically when they join.
4. "Session" chats end when both people Leave, or after a grace period.
5. Safety emoji are removed. Verification uses the digits plus a Verified state.
6. Wipe is one dialog, one confirm, with a server ack.
7. Visual direction is A, "Ash & Ember".
8. Server and contract changes are OK.
9. The Sound setting is removed.
10. PWA install is a supported path.

New on 2026-10-27: work on main, no active users, ignore mobile entirely.

### Verified code facts this plan depends on
Line numbers are as of commit `9f40d59`.

**Rate limiting, tunnel and network exposure**
- The tunnel maps `brnr-api.ashwinsathian.com` to `http://localhost:3000` (`~/.cloudflared/config.yml`).
- There's no `trust proxy` and no `getTracker` in `brnr-api/src`, so `req.ip` is loopback for every user.
- `ThrottlerModule.forRoot([{ttl: 60, limit: 120}])` (`app.module.ts:25-30`) is a 60 **ms** window in throttler 6.7.1.
- WS limits key on `handshake.address` and `client.id`, and are evicted on disconnect (`chat.gateway.ts:150-157, 276-288`).
- The API listens on `*:3000` and `serve` on `*:4174` (`lsof`).
- The web origin sends no `strict-transport-security`. CSP is strong: `script-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`.

**Hello flow** (`onClientHello`, `chat.gateway.ts:421-723`)
- Order of operations: JWT → device → frozen → participant-conflict → roster `list` → full check by **distinct userIds** → `client.join` → `roster.upsert` → TTL for the first participant → presence → wiped check → sync → ServerHello.
- Seat logic is a check-then-write race.
- It writes before it checks for a wipe.
- Burner userIds are per tab (sessionStorage, `api/client.ts:13-25`). That is the root of #2.

**Device and session identity**
- `participantId === deviceId`. It is one global identity per browser in IndexedDB `IDENTITY_KEY` (`crypto/e2ee/index.ts:86-100`), so it's linkable across chats.
- Any burner can register any deviceId (`devices.service.ts:15-36`).

**Auth and reconnect**
- Refresh tokens rotate with reuse detection that revokes the family (`auth.service.ts:88-100`).
- The client refreshes only on a REST 401 (`api/client.ts:75-84`).
- `ensureAuth()` never refreshes persisted tokens (`api/auth.ts:38-43`).
- `connect` reuses a stale closure token (`useChatSession.ts:438,467`).
- `socket.on("reconnect")` is dead code (`:631`).
- `reconnectionAttempts: 10` (`:444`).

**Messages, sync and wipe**
- Sync is `zRangeByScore(since, +inf, limit 50)`, ascending, so it returns the oldest 50 (`message-store.service.ts:453`). The client never sends `since`.
- The client replaces its message list on ServerHello (`useChatSession.ts:480-493`).
- `createdAt` comes from the client and is the ZSET score (`chat.gateway.ts:825`; `message-store.service.ts:224-225,282`).
- Wipe acks after `disconnect(true)`, so the ack is lost (`chat.gateway.ts:972-983`). The nonce is set before the wipe runs (`:941-958`).
- `ChatRecord` is a JSON read-modify-write that re-sets `EX` on every write (`chat-record.repo.ts:52-62`).
- `sessionExpire` deletes only messages and the index (`message-store.service.ts:150-166`).

**Reports**
- `POST /chats/:id/reports` stores client-supplied plaintext with no seat check (`reports.service.ts:83-125`).
- `buildReportDisclosure` and `verifyReportDisclosureItem` (in `@brnr/e2ee`) are unused.

**Client storage and UI**
- `dropSessionsOfClosedChats` deletes the sessions of every chat not open in some tab (`crypto/e2ee/index.ts:368-377`).
- Pins are never deleted on chat end.
- Styling is inline. Counted: 16 hex + 41 `rgba(` literals in TSX, 157 `fontSize`, 47 `var(--fg)`, 14 JS hover hacks.
- `index.css` has `input, textarea { outline: none }`, `overflow-x: hidden` on html and body, and an ungated `scroll-behavior: smooth`.

### Constraints
- PM2 serves `brnr-web/dist` live, so `npm -w brnr-web run build` on main **is a deploy**.
- E2E runs against `vite build --outDir dist-e2e && vite preview --outDir dist-e2e --port 4175`, with a local API (`npm -w brnr-api run start:dev`, port 3000, Redis). Deploy happens at phase exit.
- Browser floor: **Chrome/Edge 123, Safari 17.5, Firefox 125.** That provides Popover API, `light-dark()`, `<dialog>`, `:focus-visible` and Web Locks. Set `build.target` to match and record it in `DEVELOPMENT.md`. Don't use CSS anchor positioning, View Transitions, `closedby` or `:has()`.

## 🔭 Non-Goals
- `brnr-mobile`: no changes and no compatibility. The API-served mobile invite page is **deleted** (Phase 2).
- Readable history after a reload or a new tab. Plaintext stays in memory only (forward secrecy). This plan makes the UI say so.
- Any change or new release of `@brnr/e2ee`. Everything here uses its existing exports.
- QR codes (scan or display), Web Push, notifications, the Badging API.
- "Burn this code, make a new one". It needs a delete-code endpoint, which is a follow-up.
- An in-room "someone else tried to join" signal (Decision D10).
- Direction B and rebranding: logo, app icon, marketing site.
- The external security audit, which is tracked separately.

## 🧭 Decision Log (every v1 open question and every review conflict, resolved)

| # | Question | Decision | Why |
|---|---|---|---|
| D1 | Rejoin proof | A **client-generated 32-byte seat secret**, created under a Web Lock in IndexedDB *before* the first claim and sent on every hello. The server stores `sha256` and compares with `timingSafeEqual`. The seat is also **bound to the per-chat `signPk`** from the verified hello bundle. | A server-issued token has a crash window between issue and store that locks the seat forever (P-B2). Signing a challenge with the identity key adds nothing against XSS on web, because the keys are extractable in the same IndexedDB (S-1). Binding to `signPk` means a leaked secret allows denial of service at most, never a key swap (P-B3). No library release needed. |
| D2 | Can a seat be reissued? | **Never.** Leave marks the seat `left`, and it still counts toward 2. | A freed seat lets anyone holding the forwarded link in, and the remaining user would see a "key changed" alarm for what is really a new person (P-C2). |
| D3 | Identity scope | **One device identity per chat.** `deviceId`, sign/box keys, SPK and OTPs are generated per chat and deleted when the chat ends. *(Phase 2: stored as one IndexedDB database per chat, `brnr-e2ee-v2:<chatId>`, plus a `brnr-seats` database, instead of namespaced keys in one store; the library's PrekeyStore lists SPKs/OTPs per store. On create the identity is made in memory and saved once `POST /v1/chats` answers, so there is no `pending` rename.)* | One global identity links a person across burner chats (S-N3). The server already stores prekeys per chat, so the change is client-side. It also makes D1's `signPk` binding unique per chat, and removes the onboarding "Your identity" concept. |
| D4 | Code format | 12-char **Crockford base32, lowercase** (`0-9a-z` minus `i l o u`): 60 bits. Generated server-side with `SET NX`. Shown as `xxxx xxxx xxxx` using CSS gaps. Input normalises `o→0` and `i/l→1`, strips spaces, `-` and `·`, and rejects `u`. `CHAT_ID_REGEX = /^[0-9a-hjkmnp-tv-z]{12}$/`. | 48-bit hex is weak against a guess-and-take on a *waiting* chat once limits are fixed. Crockford also removes the O/0 and I/1/L confusion (S-2, U-§2). |
| D5 | Where codes travel | **Only in URL fragments**: `https://brnr.ashwinsathian.com/c#<code>`. On load, read the hash, then `history.replaceState(null,'','/c')`. The chat route is `/chat`, with no id in the URL; the chatId lives in `history.state` + sessionStorage `brnr.chat`. Availability moves to a **POST body**. The JoinPage makes **no network call before the tap**. Add `Referrer-Policy: no-referrer` and HSTS on web. | Codes are in `serve` logs, API logs, Cloudflare, synced history and link unfurlers (S-2, verified log line). Fragments never leave the browser, and with no pre-tap fetch, link previewers can't take a seat. |
| D6 | Chat lifetime | **Hard cap of 24h from creation.** Seats, messages and prekeys share `EXPIREAT chatEndsAt`, set at create and never extended. The **record** has `EXPIREAT chatEndsAt + 24h`. Any read at or after `chatEndsAt` treats the chat as `ended{expired}`, so a late hello gets "This chat burned", not "No chat with that code". A message's `expiresAt = min(serverNow + ttlSec, chatEndsAt)`. The UI shows "Chat ends at {time}". | A sliding lifetime breaks the "gone within 24 hours" promise. A fixed lifetime also removes the drift between record and roster (P-A4, S-N14). |
| D22 | Back vs Leave | The header **back arrow goes to Start and keeps the seat**; the chat shows in the Return list. **Leave** is a ⋮ menu item, is **permanent** (D2), and has a confirm dialog. | Under D2 a Leave can't be undone. v1's back button was labelled "Leave chat", which would make an ordinary navigation destroy the seat. |
| D23 | Device registration for per-chat identities | `POST /v1/chats` registers the creator's chat-scoped `deviceId` for the calling burner in the same request. The JoinPage tap calls `devices/register` with the chat-scoped `deviceId` before the claim hello. A rejoin from a new burner (new tab) re-registers before hello. The `registered` flag is keyed `userId:deviceId`. | The gateway's device check (`chat.gateway.ts:542-575`) needs a registration under the current userId. Per-chat identities mean one registration per chat per burner. |
| D7 | Session ("Until you both leave") grace | `SESSION_GRACE_SEC=600`. It applies only to involuntary absence; both seats `left` ends the chat at once. Copy: **"Gone 10 minutes after you've both left, or when the chat ends at {time}."** | Comparing safety numbers on a call puts both tabs in the background, and iOS drops those sockets. 5 min is too tight, and it also has to outlast an API restart plus reconnect backoff (P-J1). Tests use 5 s. |
| D8 | Pre-join queue | Messages auto-flush **only to the first pin ever recorded for the chat**, only while that pin is `ok`, **serially** (each waits for its send ack), only while the creator's tab is open. Cap of 20. View-once can't be queued. On a key change the queue is discarded and each item is marked "Not sent". `beforeunload` prompts while the queue is non-empty. Placeholder: **"Write now. It sends to whoever joins with your link first."** | It keeps the owner's decision honest. The joiner is trusted on first use either way, but the copy must not imply the message goes to a verified person (S-3, P-D1). |
| D9 | Identity change (TOFU mismatch) | **The chat ends for this browser.** No resume. Queue discarded, sessions and seat deleted, pin kept until `chatEndsAt`. Refusal copy in Appendix B. Supersedes SECURITY.md OQ4 (web). | With per-chat identity plus seat binding, a genuine contact can't change keys and keep the seat. A change can only be key substitution or a new person (S-5). |
| D10 | "Someone tried to join" signal | **No.** Only the metric `brnr_seat_claim_total{result}`. | The signal is unauthenticated and server-asserted, gives false alarms (your own second browser), and offers no action (P-J3). |
| D11 | Offline wipe | **Refuse the server wipe and offer the local clear.** "Clear this screen" wipes plaintext, sessions and the queue. It keeps the seat so the server wipe can be finished later, and it says so. Server wipe is idempotent, with no nonce: `{ok:true}` if already wiped. Ack is sent **before** the room is emitted to and disconnected. | A queued wipe on an offline or seized device may never run, and would tempt false "Wiped" copy. The nonce made a failed wipe look like success (P-J2, S-6). |
| D12 | Wipe confirmation vs SECURITY.md OQ5 ("no confirm") | **One `<dialog>`** with Cancel autofocused; the confirm can't land under the menu click point. Supersedes OQ5, recorded in SECURITY.md. | Owner decision. The double-click hazard is removed. |
| D13 | Burn after reading | Renamed **"View once"**. Timer starts only when `plaintext !== null`, the bubble is ≥50% visible and `!document.hidden`. The sender's bubble shows "Not opened yet", then "Burned" when the tombstone arrives. Copy: "Their BRNR deletes it 2 seconds after it shows on their screen. They could still screenshot it." | Today it fires on mount, even for undecryptable bubbles (S-N7). The copy now names its limits. |
| D14 | Reports | **Verified disclosure.** Items are `{envelopeId, message, messageKey, plaintext}`. The server checks the stored envelope, runs `verifyReportDisclosureItem`, and confirms the sender is the *other* seat. Each item is marked `verified` or `unverifiable`. The reporter must hold a seat. | Fabricated reports are possible today (S-N2). The existing library API solves it with no release. |
| D15 | Onboarding | **Deleted.** First visit lands on Start. "Not independently audited" moves to Start and to the Encrypted status popover. | It's a forced 3-screen tour, its dots are a Blocker (#14), and its "Your identity" emoji screen is wrong under D3 (U-§3). |
| D16 | Quick replies ("lol / brb…") | **Deleted.** | A generic template tell, and they hide the typing indicator (U-§3). |
| D17 | "Return to your open chat" (PWA) | Built from local `seat:<chatId>.chatEndsAt` only. **No network call at launch**; availability is checked on tap. Rows read "Chat started 14:02 · ends 14:02 tomorrow", never the code. Max 5. Expired seats, pins and identities are swept at startup. Copy: "This browser remembers chats you're still in until they end. Chats opened in Safari stay in Safari." | Querying availability for every stored chat at launch links them together in server logs. iOS PWA storage is separate from Safari (S-10, P-F1, P-F3). |
| D18 | Danger colour | Dark **#FF94B4**, light **#8E1F4F**. Always icon + verb. | v1's pink #FF6B8A is ΔE 8.8 from ember and identical to it in greyscale. Light #C0392B is ΔE 2.6 from light ember (U-0). |
| D19 | Sent bubble | Dark **#9A3119** with #F5EDE8 text (6.42:1, APCA Lc 78.8). Light #A8361B with #FFF (6.55). | v1's solid ember with charcoal text is Lc 47, unreadable for long messages (U-0). |
| D20 | `--warning`, `--receipt`, `--accent-text` | Not created. "Made new keys" becomes an info banner. Receipts use muted. Light ember is a single value, #A8361B. | Ember, amber and danger shared one 30° hue band (U-0). |
| D24 | Log retention (decided in Phase 0) | **A BRNR-only LaunchAgent (`com.brnr.logrotate`) with `scripts/brnr-logrotate.sh`, not pm2-logrotate.** Daily, one gzipped copy per log (≤ ~48 h), covers `cloudflared.err.log` too. | pm2-logrotate is global to the PM2 daemon (it would delete other projects' logs), installs into that daemon at runtime with unpinned `latest` deps while the daemon holds production secrets, and can't see cloudflared's launchd-written log. `newsyslog` needs root. |
| D21 | `.loupe.md` profile | Write it in Phase 0 from the confirmed draft (EVIDENCE.md) with `direction: "Ash & Ember"`. | Lets later loupe runs judge against the direction. |

## 🏗 Architecture

### System diagram
```
Start ── POST /v1/chats {chatTtl, deviceId(chat-scoped), signPk, seatSecretHash}
          → {code, chatEndsAt}   (server: SET NX record; Lua claimSeat seat 1)
          → navigate("/chat", {replace, state:{chatId}})

Share ── lib/share: https://brnr.ashwinsathian.com/c#<code>  (Web Share → clipboard → select)

/c#code ── JoinPage: hash → replaceState('/c') → "Join chat" (no network before tap)
          tap → new chat identity + seat secret (Web Lock) → hello{intent:"claim"}

/chat ── hello{intent:"rejoin", seatSecret, e2eeDeviceBundle} via emitWithAck
          ack: {ok:true, self, roster, sync{ids, messages, wiped, serverNow}, chatEndsAt, ttl}
             | {ok:false, code: CHAT_NOT_FOUND|CHAT_ENDED{reason}|CHAT_FULL|NOT_SEATED|SEAT_MISMATCH|CLIENT_OUTDATED|UNAUTHENTICATED}
          events: chat:presence{participantId, online} · chat:participant_joined (CLAIMED only)
                  chat:participant_left (terminal) · chat:ended{reason, by?} · chat:seat_moved

Server per chat (Redis; seats/msgs/prekeys EXPIREAT chatEndsAt, record EXPIREAT chatEndsAt+24h):
  HASH  chat:{id}:record  state(open|ended) endReason(left|absent|wiped|frozen|expired|identity) ttlOption createdAt absentSince wipedBy
  HASH  chat:{id}:seats   p:<participantId> → {deviceId, signPk, secretHash, state(active|left), claimedAt, nickname}
  ZSET  brnr:grace        member chatId, score deadline
  msgs/idx/tomb/prekey/otp  (unchanged keys; deleted by endChat)

Client per chat (IndexedDB, all deleted at end/leave/sweep):
  identity:<chatId>  seat:<chatId>{secret, chatEndsAt, createdAt}  pin:<chatId>{…, verifiedAt?}  sessions(conv=chatId)
```

### Component inventory

| Component | New/Mod | Notes |
|---|---|---|
| `brnr-contracts/src/chat-id.ts` | Mod | Crockford regex; `normalizeChatCode()` |
| `brnr-contracts/src/ws/chat.events.ts`, `chat.types.ts` | Mod | Hello `{intent, seatSecret, e2eeDeviceBundle}` (drop `chatTtl`, `since`, `participantId`, since participantId = chat deviceId from the bundle). Hello ack union. `Leave`, `Presence`, `ParticipantLeft`, `Ended`, `SeatMoved`. Error codes as in the diagram. `SyncPayload {ids, messages, wiped, serverNow}`. Envelope gains server `createdAt` + `expiresAt`. Report disclosure DTO. |
| `brnr-contracts/src/rest/chats.dto.ts` | Mod | `CreateChatRequest/Response`. `AvailabilityRequest {code}` → `{status: not_found\|waiting\|unavailable}`. Remove `participantCount`, `open`, `full`. |
| `brnr-api/src/main.ts` | Mod | `listen(port, BIND_HOST ?? '127.0.0.1')`. No `trust proxy` (Phase 0 deviation: the guard reads `CF-Connecting-IP` from a loopback peer; trust proxy would let `X-Forwarded-For` steer `req.ip`) |
| `brnr-api/src/common/throttle/cf-throttler.guard.ts` | New | `getTracker = cf-connecting-ip` only when `req.ip` is loopback, else `req.ip`; `shouldSkip` for non-HTTP contexts (APP_GUARD also runs on gateway handlers) |
| `brnr-api/src/common/ws-rate.ts` | New | Redis `INCR`+`EX` WS limits keyed by the same IP; per-IP socket-connect limit 30/min; not evicted on disconnect |
| `brnr-api/src/chat/chats.controller.ts`, `chats.service.ts` | Mod | `POST /v1/chats`, `POST /v1/chats/availability`; limits in Phase 2 |
| `brnr-api/src/chat/seats.repo.ts` + `lua/claim-seat.lua`, `lua/touch.lua`, `lua/end-if-absent.lua`, `lua/end-chat.lua` | New | Atomic seat claim/rejoin, grace and end |
| `brnr-api/src/messages/chat-record.repo.ts` | Rewrite | Redis HASH with per-field `HSET`; `EXPIREAT` once |
| `brnr-api/src/messages/message-store.service.ts` | Mod | Server timestamps, `sync()` new shape, `endChat` cleanup, `putMessage` rejects if not `open` |
| `brnr-api/src/chat/chat.gateway.ts` | Mod | Hello rewrite (acked; checks before writes); `NOT_READY` for pre-hello events; wipe ack order; Leave; presence; grace; block → `endChat(frozen)`; `bundleResponse` only for active seats |
| `brnr-api/src/chat/reports.service.ts` | Mod | Verified disclosure; seat required |
| `brnr-api/src/devices/*` | Mod | Drop `deviceName`; web device-record TTL = chat lifetime |
| `brnr-api/src/presence/chat-roster.repo.ts` | Delete | Replaced by `seats.repo.ts` |
| `brnr-api/src/share-link/*` | Delete | Mobile-only invite page with placeholder App Store id |
| `brnr-api/src/common/logger` | Mod | Log `cid = HMAC(bootKey, chatId).slice(0,10)`, never raw chatId or code |
| `brnr-web/serve.json` | Mod | HSTS `max-age=31536000; includeSubDomains`; `Referrer-Policy: no-referrer` |
| `brnr-web/ecosystem.config.cjs` | Mod | `serve -l tcp://127.0.0.1:4174` |
| `brnr-web/src/api/client.ts`, `api/auth.ts` | Mod | Single-flight `getFreshAccessToken()`; epoch expiry; refresh 401 → new burner; registered flag keyed by userId; no `deviceName` |
| `brnr-web/src/crypto/e2ee/index.ts` | Mod | `ctx(chatId)`: identity per chat; prekeys namespaced per chat; `forgetChat` deletes identity, seat, pin, sessions; startup sweep by `chatEndsAt`; `dropSessionsOfClosedChats` → removed (sessions die with the chat) |
| `brnr-web/src/lib/messageMerge.ts`, `roomPhase.ts`, `ttlCopy.ts`, `share.ts`, `chatCode.ts`, `seat.ts` | New | Pure modules, each with a vitest file |
| `brnr-web/src/hooks/useChatSession.ts` | Rewrite | Acked hello, `ready` gating, merge, queue, expiry timer, presence, ended, wipe/leave acks, Web Lock |
| `brnr-web/src/index.css` + new `src/ui.css` | Rewrite | Tokens (Appendix A) with `light-dark()`; all component/state styling as classes; logical properties |
| `brnr-web/src/components/ui/*` | Rewrite | `Button`, `Dialog` (native `<dialog>`), `Menu` (Popover), `Toast`, `Toggle`, `RadioGroup` |
| `brnr-web/src/pages/JoinPage.tsx`, `ChatRefusal.tsx`, `components/chat/CodeCard.tsx` | New | |
| `OnboardingPage.tsx`, `AmbientBackground.tsx`, `hooks/useFocusTrap.ts`, `public/sw.js`, `tests/e2e/01-onboarding.spec.ts` | Delete | |
| `SECURITY.md`, `docs/design-system.md`, `DEVELOPMENT.md`, `MAINTENANCE.md`, `PrivacyPage.tsx`, `.loupe.md` | Mod/New | |

### Data flow

**Create (Start → "Start a chat"):**
1. `seat.ts` creates `identity:<chatId?>`. There is no chatId yet, so the identity is created under the temporary key `pending`.
2. It posts `POST /v1/chats {chatTtl, deviceId, signPk, seatSecretHash}`.
3. The server generates the code with `SET NX`, writes the record, claims seat 1 with `claimSeat`, and sets `EXPIREAT`.
4. The response is `{code, chatEndsAt}`. The client renames `pending` to `<code>` atomically, under the lock.
5. The client navigates to `/chat` with `replace`.
6. Hello with `intent:"rejoin"` gets `REJOIN`.

**Join (`/c#code` tap):**
1. Normalise the code and create the identity and seat secret.
2. Hello with `intent:"claim"` runs `claimSeat`:
   - `CLAIMED` → emit `participant_joined`.
   - `FULL`, `ENDED` or `NOT_FOUND` → ChatRefusal, and delete the local identity and seat.

**Rejoin (`/chat`, Return list, reload):**
1. `seat:<chatId>` exists.
2. Take the Web Lock `brnr-seat:<chatId>`. If another tab holds it, show "This chat is open in another tab." with "Use it here" (`steal:true`).
3. Hello with `intent:"rejoin"` runs `claimSeat`:
   - `REJOIN` → emit `presence{online:true}`.
   - If another socket already holds this seat, the server sends `seat_moved` to it.
4. `SEAT_MISMATCH` or `NOT_SEATED` → refusal: "This chat is tied to the browser you joined it in. Open it there."

**Order of checks in hello:**
1. JWT. On failure the ack is `UNAUTHENTICATED`, and the client runs one single-flight refresh and retries once.
2. Protocol version. On failure `CLIENT_OUTDATED`, and the client runs an SW update and reloads.
3. Device registration for the chat-scoped deviceId.
4. `HGETALL record`: missing → `CHAT_NOT_FOUND`; `state=ended` → `CHAT_ENDED{reason, by}`.
5. `claimSeat`.
6. `client.join`.
7. `touch` (Lua: `HDEL absentSince`, `ZREM grace`).
8. presence register.
9. sync.
10. Ack.

No writes happen before step 5.

**Send:**
1. Wait for `ready`.
2. `emit(SendMessage, payload, ack)` with a 10 s timeout. Timeout or `{ok:false}` → `sendFailed`, with Retry and Delete.
3. The server stamps `createdAt` and `expiresAt` and scores the ZSET by server time.

**Expiry:**
1. The client keeps `skew = serverNow − Date.now()` from each ack.
2. A per-message timer fires at `expiresAt − skew`. It runs the burn animation and then removes the message.
3. Sync never returns expired ids.

**Absence and grace:**
1. On disconnect, if presence for the chat is 0: `HSET absentSince` and `ZADD brnr:grace now+600`.
2. A per-chat `setTimeout` plus a 60 s sweep runs `end-if-absent(chatId, expectedAbsentSince)`.
3. Only seated hellos call `touch`.
4. This applies only to `ttlOption=session`. Other TTLs end at `chatEndsAt` or when both seats are `left`.

**End (`endChat(id, reason, by?)`, Lua + pipeline):**
1. `HSET state=ended endReason by`; keep the record 24h after the end so late hellos get `CHAT_ENDED`, then it disappears and becomes `not_found`.
2. Delete msgs, idx, tomb, seats, prekeys, OTPs, waiters and the grace member.
3. Emit `chat:ended`.
4. `fetchSockets` → disconnect.

**Leave:**
1. `leave` is acked **before** the disconnect.
2. The seat becomes `state=left`, `secretHash` is cleared, and the bundle and OTPs are deleted.
3. Emit `participant_left`.
4. If every claimed seat is `left`, run `endChat(left)`.
5. The remaining participant's room phase becomes `contactLeft` (terminal; composer disabled).

### Data model (Redis)
- `chat:{id}:record` is a HASH. Fields:
  - `state` (`open|ended`)
  - `endReason`
  - `endedBy?`
  - `ttlOption` (`1h|4h|24h|session`)
  - `createdAt`
  - `chatEndsAt`
  - `absentSince?`
  - The record's `EXPIREAT` is `chatEndsAt + 24h` (D6); a read after `chatEndsAt` means `ended{expired}`.
- `chat:{id}:seats` is a HASH with fields `p:<participantId>`, each a JSON value `{deviceId, signPk, secretHash, state, claimedAt, nickname?}`. `claimSeat` counts **all** `p:*` fields, `left` ones included, and refuses at ≥2.
- `brnr:grace` is a ZSET.
- Message envelope: add server `createdAt`, server `expiresAt` and `burnAfterReading` (unchanged). Remove the client `createdAt` from the stored score.
- Report record: items `[{envelopeId, verified: boolean, plaintext, senderSeat: "other"|"self"}]`, TTL 30 days (disclosed).

### API
- **`POST /v1/chats`** (JWT)
  - Request: `{chatTtl, deviceId, signPk, seatSecretHash}`.
  - Response 201: `{code, chatEndsAt}`.
  - Limits: 10/min/IP and 200/day/IP.
- **`POST /v1/chats/availability`** (JWT)
  - Request: `{code}`.
  - Response: `{status: not_found|waiting|unavailable}`.
  - Limits: 30/min/IP, plus 20 `not_found` per hour per IP, then 429.
  - Called **only** from the Start join field on submit. Never on the JoinPage before the tap, never at PWA launch.
- **`POST /v1/chats/reports`**
  - Request: `{code, seatSecret, category, note?, items: ReportDisclosureItem[]}`.
  - Limit: 3/day/IP, keyed on the real IP.
- **`POST /v1/chats/block`**: authorised by `seatSecret`, not deviceId. Runs `endChat(frozen, by)`.
- **WS `chat:client_hello`** (acked; 20/min/IP). WS `chat:leave` (acked). WS `chat:panic_wipe` (acked, idempotent, no nonce).
- **Pre-hello events** get `{code:"NOT_READY"}` and no unauth disconnect.
- **Deleted:** `GET /chats/:id/availability`, the hello fields `chatTtl`/`since`/`participantId`, the `ws_*` userId-based full check, the share-link module.

### Infrastructure
- New env:
  - `SESSION_GRACE_SEC=600`;
  - `JWT_REFRESH_TTL_SEC=86400` for web burners. Existing env, now 24h: no burner needs to outlive a chat, because a refresh 401 mints a new burner.
- Log retention: LaunchAgent `com.brnr.logrotate` runs `scripts/brnr-logrotate.sh` daily at 00:05 over `~/.brnr/logs/*.log` (PM2 apps and cloudflared), keeping one gzipped copy, so no line outlives ~48 h. Installed by `scripts/server-setup.sh` (D24).
- `serve.json` headers. Bind both API and web to `127.0.0.1`. The tunnel already targets localhost.

## 🔀 Alternatives Considered

| Option | Pros | Cons | Verdict |
|---|---|---|---|
| Server-issued seat token in ServerHello (v1) | Simple | Crash or race window between issue and store means permanent self-lockout (P-B2) | Rejected → D1 |
| Identity-key challenge signature | Strong binding | Needs a new `@brnr/e2ee` export and release; no gain against XSS on web | Rejected; D1 gets the binding via `signPk` match |
| Global identity with per-chat seat | Smaller change | Contacts can link a browser across chats (S-N3) | Rejected → D3 |
| Path links `/c/<code>` + server-side redirect | Familiar | Code ends up in logs, Cloudflare, history and unfurlers (verified) | Rejected → D5 |
| Sliding chat lifetime | Long chats survive | Breaks the 24h promise; record and roster drift | Rejected → D6 |
| TOFU "resume without checking" | Avoids false ends | With seat binding a key change is never benign; resume is a MITM bypass | Rejected → D9 |
| Keep onboarding, fix dots | Less churn | Forced tour; the identity screen becomes wrong under D3 | Rejected → D15 |
| Keep inline styles, swap literals | Smaller diff | Inline styles can't express `:hover`, `:focus-visible`, `forced-colors` or `prefers-contrast` (U-0.8) | Rejected → `ui.css` |

## ⚖️ Tradeoffs
- **Per-chat identity costs per-chat device registration and prekey publish** (about 1 extra REST call per chat). A browser can't be "recognised" across chats. That is the point.
- **A hard 24h cap ends long conversations mid-flow.** The header shows "Chat ends at {time}" from creation, so it is never a surprise.
- **Grace keeps session ciphertext up to 10 min after both tabs close.** The copy says so.
- **Fragment links can't be read by server-side previews.** Shared links get a generic unfurl. That is intended.
- **The pre-join queue sends to whoever joins first.** The placeholder says exactly that.
- **No history after a reload or in a new tab.** The UI collapses undecryptable items into one row instead of showing N ghosts.

## 😱 Risks

| Risk | L | I | Score | Mitigation |
|---|---|---|---|---|
| `npm -w brnr-web run build` on main is an instant live deploy of half-done work | H (3) | M (2) | 6 | Phase exit is the only build. During a phase, use `dist-e2e` + preview on :4175. `DEVELOPMENT.md` "Live dist" section (Phase 0). |
| Per-chat identity refactor breaks the E2EE store (keys, prekeys, sessions keyed wrong) | M (2) | H (3) | 6 | Do it first in Phase 2 behind `ctx(chatId)`. Extend `crypto/e2ee/store.test.ts` and `adapter.test.ts`: two chats → disjoint keys, sessions and prekeys. Two-browser e2e before any UI work. `npm run e2ee:verify` unchanged. |
| Lua scripts wrong under concurrency | M (2) | H (3) | 6 | jest against real Redis (docker-compose service in CI): 10 concurrent claims → 1 `CLAIMED`; touch vs end-if-absent interleavings; frozen survives 100 interleaved writes. |
| Merge keeps messages the server deleted while offline | M (2) | H (3) | 6 | Merge is authoritative on `sync.ids` (deleted, expired and burned are absent → dropped). `wiped` flag. vitest table (8 cases). e2e "delete while offline". |
| `getTracker` trusts a spoofed `CF-Connecting-IP` | L (1) | H (3) | 3 | Trust the header only when `req.ip` is loopback, and bind the API to 127.0.0.1, so only cloudflared can reach it. jest: non-loopback request with the header → tracker = `req.ip`. |
| Hello ack timeouts on slow networks cause retry storms | M (2) | M (2) | 4 | Single in-flight hello per socket; ack timeout 10 s; exponential backoff from socket.io; `reconnectionAttempts: Infinity` with 30 s max delay. |
| Redis growth from `POST /v1/chats` abuse | L (1) | M (2) | 2 | 10/min + 200/day per real IP; records ~400 B with EXPIREAT ≤24h; `brnr_chats_created_total` metric. |
| Copy drift from behaviour | M (2) | M (2) | 4 | One `ttlCopy` source; copy inventory (Appendix B) checked in the Phase 6 PR; grep ACs. |

## 🔗 Dependencies
- **Upstream:**
  - `@brnr/contracts` (workspace; `npm run build:contracts` before API and web).
  - `@brnr/e2ee` 1.0.0, unchanged. Uses the existing exports: `generateDeviceIdentity`, `buildDeviceBundle`, `buildReportDisclosure`, `verifyReportDisclosureItem`, `computeSafetyNumber`.
  - Redis 7, Lua `EVALSHA`.
  - `@nestjs/throttler` 6.7.1.
  - socket.io 4.8 (`emitWithAck`, `timeout`).
  - `lucide-react` (installed).
  - **New:** `@fontsource/jetbrains-mono` 5.3.0, OFL-1.1, `latin-500.css` only.
  - macOS launchd (`com.brnr.logrotate`, D24).
- **Downstream:** `infra/fallback-worker`. `/__brnr/status` is reused by the connectivity copy, and nothing in this plan changes it.
- **External:**
  - Cloudflare tunnel, which forwards `CF-Connecting-IP`.
  - Browser floor as in Constraints.
  - Privacy page and SECURITY.md text changes (owner-authored legal copy).

## 📅 Phases & Milestones

Each phase is one PR to main and exits with `npm run check:all` green. The **only build of `brnr-web/dist`** happens at phase exit (= deploy), followed by a two-browser production smoke test.

### Phase 0: Infra truth and hard stops (~2d)
**Goal:** Close the critical security and infra holes. Make chats survive 15+ minutes.

**Tasks:**
- [x] **(S-N1) Rate limits per real client IP.** `cf-throttler.guard.ts`, registered as `APP_GUARD` in place of `ThrottlerGuard`. `app.set('trust proxy','loopback')`. Set `ttl` to ms everywhere: `app.module.ts:27`, `auth.controller.ts:35,55`, `chats.controller.ts:68`, plus the report and block decorators.
  - AC: a jest + supertest spec.
    - Requests with `CF-Connecting-IP: 1.1.1.1` and `2.2.2.2` each get 5 burners/min, and the 6th from 1.1.1.1 returns 429 while 2.2.2.2 is still served.
    - A request from a non-loopback `req.ip` carrying the header is tracked by `req.ip`.
- [x] **WS rate limits move to Redis by IP.** Hello 20/min/IP, connect 30/min/IP, not evicted on disconnect (`common/ws-rate.ts`).
  - AC: jest: 21 hellos from one IP across 21 new sockets → the 21st is refused.
- [x] **(S-N8/N9) Headers and binding.**
  - `serve.json`: HSTS + `Referrer-Policy: no-referrer`.
  - `ecosystem.config.cjs`: `-l tcp://127.0.0.1:4174`.
  - API: `listen(port,'127.0.0.1')`.
  - **Tunnel:** change `~/.cloudflared/config.yml` services from `http://localhost:3000` and `http://localhost:4174` to `http://127.0.0.1:3000` and `http://127.0.0.1:4174`, and restart the `com.brnr.cloudflared` launchd job. `localhost` may resolve to `::1`, which no longer listens. Update the `scripts/server-setup.sh` template the same way.
  - AC:
    - `curl -sI https://brnr.ashwinsathian.com` shows `strict-transport-security` and `referrer-policy: no-referrer`.
    - `lsof -nP -iTCP:3000 -sTCP:LISTEN` and `:4174` show `127.0.0.1` only.
- [x] **(#1, P-A7, P-A9) Session survival.**
  - `getFreshAccessToken()`: single-flight; expiry epoch from `accessExpiresInSec` at receipt; refresh when <60 s remain.
  - Refresh 401 → `clearTokens()`, new burner, re-register device (registered flag keyed by userId).
  - `connect` handler awaits the fresh token before hello.
  - Delete the dead `reconnect` handler.
  - `reconnectionAttempts: Infinity`, `reconnectionDelayMax: 30000`.
  - Call `socket.connect()` on `online` and on `visibilitychange→visible`.
  - AC:
    - vitest: two concurrent calls → 1 fetch; a refresh 401 → `auth/burner` then `devices/register`.
    - e2e on a local API with `JWT_ACCESS_TTL_SEC=60`: a chat idle 3 min, then offline 90 s, then online → "Encrypted" within 10 s. A reload also recovers.
- [x] **(P-A2, D11) Wipe ack order.** Ack, then emit `ChatWiped`, then disconnect the room. Drop the nonce. Idempotent `{ok:true}` if already wiped. Client: `socket.timeout(8000).emitWithAck`; success on ack ok **or** a `ChatWiped` event.
  - AC:
    - e2e with real sockets: the wipe resolves and the wiped screen shows within 2 s.
    - jest: a second wipe call → `{ok:true}`.
- [x] **(#16) Remove Sound** (row and pref).
  - AC: `grep -rn soundEnabled brnr-web/src` = 0.
- [x] **(#15) Remove the 5 s auto-navigation.**
  - AC: the page stays on `/` for 60 s after "Start a chat".
- [ ] **(S-N5) Logs.** *(cid redaction, `serve -L`, log truncation done. Retention is a BRNR-only LaunchAgent, `com.brnr.logrotate` running `scripts/brnr-logrotate.sh`, instead of pm2-logrotate — see phase log, Decision D24; its one-time install is the owner's)* Logger replaces `chatId` and `code` fields with `cid` = HMAC(boot key). Install pm2-logrotate (daily, retain 2) and add it to `scripts/server-setup.sh`.
  - AC:
    - jest: logger output for a hello contains no 12-char chat code.
    - `launchctl list | grep com.brnr.logrotate` shows the agent (D24; was `pm2 conf pm2-logrotate` shows `retain: 2`).
    - Truncate the existing logs once by hand (they contain codes).
- [x] **Docs.**
  - `DEVELOPMENT.md` "Live dist" section (build = deploy; `dist-e2e` + :4175 preview; local API with short-TTL env).
  - Write `.loupe.md` (D21).
  - `.gitignore` `.playwright-mcp/` and `dist-e2e/` (**done at plan commit**).
  - AC: the files exist; `git check-ignore .playwright-mcp dist-e2e` prints both.

**Exit:** deploy API + web. Two-browser production smoke test: create, join, 20 min idle, send. `curl` header checks pass.

### Phase 1: UI foundation, tokens and primitives (~3d) (U-§1–§3; was v1 P4a)
**Goal:** Every later screen is built from tokens and classes, never literals.

**Tasks:**
- [x] **Tokens.** Write the Appendix A tokens into `index.css` with `light-dark()` + `color-scheme`; the `prefers-contrast: more` and `forced-colors` blocks; delete `--fg`, `--olive`, `--shadow-ember`, aliases, `.glass`, `.gradient-text`.
  - Fix the reset: remove `input, textarea {outline:none}` and the `:focus-visible` border-radius; `overflow-x: hidden` off html and body; `scroll-behavior` gated on reduced motion.
  - `index.html`: light-aware inline `<style>`, two `theme-color` metas with `media`.
  - AC:
    - `src/styles/contrast.test.ts` parses `index.css`, composites tints and asserts every Appendix A pair (4.5 text / 3 non-text) for dark, light and more-contrast: green.
    - A fresh profile with `colorScheme:'light'` paints `#FAF5F2` before React mounts (screenshot at `domcontentloaded`).
- [x] **Type.**
  - rem scale (Appendix A).
  - Plus Jakarta 400/600/800 only.
  - `@fontsource/jetbrains-mono/latin-500.css`; `--font-mono` with `font-variant-ligatures:none`.
  - `.num` = `tabular-nums`.
  - No `textTransform`.
  - AC:
    - At root font size 32px, computed message text = 32px and meta = 24px (Playwright).
    - `grep -rnE 'fontSize: ?[0-9]|textTransform' brnr-web/src` = 0, once the Phase 4/6 migrations finish. This phase enforces it for files touched.
- [x] **`src/ui.css`, classes for every state.** Delete all 14 `onMouseEnter`/`onMouseLeave`/`onMouseDown` style hacks. Logical properties only. `:dir(rtl) .icon-dir{transform:scaleX(-1)}`.
  - AC:
    - `grep -rn "onMouseEnter\|onMouseLeave\|onMouseDown" brnr-web/src` = 0.
    - `grep -rnE "margin-left|margin-right|padding-left|padding-right|[^-]left:|[^-]right:" brnr-web/src/ui.css` = 0.
- [x] **Primitives** (spec in Appendix C):
  - `Button` (primary / secondary / text / danger; `aria-busy` loading; min 2.75rem; wraps);
  - `Dialog` on native `<dialog>.showModal()` with a `returnFocus` prop, replacing Modal and `useFocusTrap`;
  - `Menu` (Popover API `popover="auto"`, positioned from the trigger rect, flips, `role=menu`, arrows/Home/End, Escape returns focus);
  - `Toast` (one `role=status` container, below the header, ≥5 s, pauses on hover/focus, 32px close);
  - `Toggle` (`input role=switch` stretched over the track, sibling focus ring);
  - `RadioGroup` (`fieldset`/`legend`, visible native radios with `accent-color`).
  - AC:
    - vitest + Playwright component checks.
    - Escape on Menu → `activeElement` is the trigger.
    - Closing a Dialog opened from a menu item → focus on the `returnFocus` target.
    - Exactly 1 `role=switch` per toggle.
    - Radios visible under `forcedColors:'active'`.
- [x] **Deletions:**
  - `AmbientBackground` and keyframes (`emberGlow`, `shimmer`, `scaleIn`, `statusPulse`, `pulse`, `blink`, `bubbleIn`, `page-enter`, `wipeFlash`, `expandPulse`);
  - `OnboardingPage` and `onboardingCompleted`;
  - `tests/e2e/01-onboarding.spec.ts`;
  - the quick-reply row;
  - `public/sw.js`;
  - Reset onboarding;
  - Settings "Report a concern".
  - AC: the greps in Phase 7 for these names = 0. The first visit lands on Start.

**Exit:** deploy (visual refresh on existing screens). measure-runner on Start in both themes = 0 contrast fails.

### Phase 2: Server core and per-chat identity (~6d) (Rework A; P-A3–A6, A8, B1–B5, C1–C11; S-1, 2, 5, 6, 8)
**Goal:** Correct, atomic chat lifecycle; codes that never leak; one identity per chat.

**Tasks:**
- [x] **Contracts:** the full v2 wire (component inventory row) and the Crockford `CHAT_ID_REGEX` + `normalizeChatCode`.
  - AC: `npm run build:contracts`; API and web typecheck; vitest on `normalizeChatCode`: `"O1L-ab cd·EF"`-style inputs map correctly, `u` is rejected.
- [x] **`ChatRecord` → HASH** with per-field `HSET` and `EXPIREAT chatEndsAt` set once. `seats.repo.ts` with the Lua scripts `claim-seat` (returns `REJOIN|CLAIMED|FULL|SEAT_MISMATCH|NOT_SEATED|ENDED`, counts left seats), `touch`, `end-if-absent` and `end-chat`.
  - AC (jest on real Redis):
    - 10 concurrent claims from distinct devices → exactly 1 `CLAIMED`, 9 `FULL`;
    - a correct secret with a different `signPk` → `SEAT_MISMATCH`;
    - claiming an existing participantId without a secret → `NOT_SEATED`, seat unchanged;
    - a left seat + a new claimer → `FULL`;
    - `frozen` survives 100 interleaved `absentSince` writes.
- [x] **`POST /v1/chats`** (Crockford code via `SET NX`, atomic seat 1) and **`POST /v1/chats/availability`** (body; `not_found|waiting|unavailable`; limits as in API Design).
  - AC: jest:
    - 201 with a code matching the regex;
    - 11/min → 429;
    - 21 `not_found` lookups/h from one IP → 429;
    - `unavailable` for full, ended and wiped alike.
- [x] **Hello rewrite.** Acked; checks before writes (order as in Data Flow); `NOT_READY` for pre-hello events; `ParticipantJoined` only on `CLAIMED`; presence events from `PresenceRegistry` 0↔1 transitions; a second live socket on the same seat → `seat_moved` to the old one; `CLIENT_OUTDATED` replaces the reused `DEVICE_NOT_REGISTERED`.
  - AC: jest:
    - hello to an unknown code → `CHAT_NOT_FOUND`, and no Redis keys are written (check `KEYS chat:{id}:*` = 0);
    - hello to an ended chat → `CHAT_ENDED{reason}`;
    - a rejoin emits presence and not `participant_joined`;
    - a send before hello → `NOT_READY` and the socket stays connected.
- [x] **Messages.**
  - Server-stamped `createdAt` and `expiresAt = min(now+ttl, chatEndsAt)`; ZSET score = server time.
  - `sync()` returns `{ids (all live), messages (newest 200, chronological), wiped, serverNow}`.
  - `putMessage` refuses when state ≠ open.
  - Send acked.
  - AC: jest:
    - 120 messages → sync returns 120 ids and the newest 120 messages;
    - a client `createdAt` of 1990 is ignored;
    - a message's `expiresAt` ≤ `chatEndsAt`.
- [x] **End, Leave, grace and block.**
  - `endChat` deletes every chat key and keeps the record 24h with `state=ended`.
  - Leave: acked before disconnect; seat `left`; bundle and OTPs deleted; all seats left → end.
  - Grace: `brnr:grace` ZSET + `setTimeout` + 60 s sweep (`ponytail:` note naming the single-process ceiling).
  - Block: authorised by seat secret; `endChat(frozen, by)`.
  - `bundleResponse` only for active seats.
  - AC: jest with fake timers:
    - session chat, both disconnect, reconnect at 599 s → messages kept;
    - at 601 s → `CHAT_ENDED{absent}`;
    - timers cleared (restart) + sweep → ended;
    - two Leaves → ended at once;
    - after Leave, a bundle request for the left seat → `found:false`.
- [x] **(D14) Verified reports** on `POST /v1/chats/reports`.
  - AC: jest:
    - an altered plaintext → item `verified:false`;
    - a valid disclosure of the other seat's message → `verified:true`;
    - an own message → `senderSeat:"self"`, unverifiable;
    - reporting without a seat → 403.
- [x] **Devices.** Drop `deviceName`. Device-record TTL = 24h. Delete `share-link` module and `chat-roster.repo.ts`.
  - AC: grep `deviceName` in `brnr-web/src` = 0; `share-link` directory absent; jest green.
- [x] **(D3) Web per-chat identity.**
  - `ctx(chatId)`. Store keys `identity:<chatId>`, `spk:<chatId>:*`, `otp:<chatId>:*`, `seat:<chatId>`, `pin:<chatId>`.
  - `forgetChat(chatId)` deletes all of them plus the chat's sessions.
  - The startup sweep deletes everything whose `seat.chatEndsAt < now`.
  - Remove `dropSessionsOfClosedChats`.
  - `pin.verifiedAt` survives same-key updates and drops on change (`nextChatPin` already does this; add a test).
  - Pins are never deleted on a server error code, only by user action or the sweep.
  - AC: vitest (fake-indexeddb):
    - two chats → different `deviceId`, `signPk` and sessions;
    - `forgetChat(a)` leaves b intact;
    - sweep with a clock past `chatEndsAt` → zero keys for that chat;
    - a `CHAT_NOT_FOUND` response leaves the pin intact.
- [x] **Web lifecycle hook** (`useChatSession` rewrite, part 1).
  - Acked hello and `ready` gating for every emit.
  - Web Lock `brnr-seat:<chatId>` with "This chat is open in another tab. [Use it here]".
  - `seat_moved` → "Moved to another tab".
  - `mergeSync` (authoritative on `ids`; keeps `queued`, `pending` and `sendFailed`; `wiped` clears all).
  - Server-skew expiry timer.
  - Send ack → `sendFailed` with Retry and Delete.
  - Pre-join queue per D8.
  - Undecryptable items before the first decrypted one collapse into "{n} earlier messages can't be shown in this tab."
  - View-once per D13.
  - Nickname hydrated from the ack `self.nickname`.
  - AC:
    - vitest `messageMerge` (8 cases: pending kept, failed kept, absent-from-ids dropped, wiped clears, duplicate by clientMessageId, plaintext preserved, server order, queued kept);
    - vitest queue (flush only on first pin `ok`, serial, cap 20, discard on key change);
    - vitest view-once (no burn while `plaintext===null` or `document.hidden`).
- [x] **Web routes.**
  - `/c` JoinPage per D5.
  - `/chat` with no id in the URL.
  - `ChatRefusal` for `CHAT_NOT_FOUND`, `CHAT_ENDED{reason,by}`, `CHAT_FULL`, `NOT_SEATED`, `SEAT_MISMATCH` and identity change (D9), with copy from Appendix B and focus on the h1.
  - Start "Start a chat" → `POST /v1/chats` → `/chat` (replace).
  - Start join field → normalise → availability → Join.
  - `CLIENT_OUTDATED` → SW `update()` + `SKIP_WAITING` + reload on `controllerchange`.
  - AC: e2e `09-lifecycle.spec.ts`:
    - create → join → message both ways;
    - B closes the tab and reopens via Return or history → "Encrypted" and can send;
    - the same chat in 2 pages → exactly 1 composer;
    - typo code → "No chat with that code…", and `availability` stays `not_found`;
    - loading `/c#code` without a tap → availability `waiting` (seat not taken);
    - third person → refusal page with no composer;
    - creator queues 3, joiner joins 20 s later → 3 arrive in order;
    - delete-while-offline → gone after reconnect;
    - session grace with `SESSION_GRACE_SEC=5`;
    - token expiry with `JWT_ACCESS_TTL_SEC=60`;
    - a request log for the whole run contains no 12-char code in any URL, and `page.url()` never contains it after load.

**Exit:** jest, vitest and e2e green. Deploy contracts, then API, then web. SECURITY.md updated: OQ4 and OQ5 superseded; "Seats keep out other people with the code, not the server"; per-chat identity; report verification.

### Phase 3: Room phase and waiting room (~2.5d) (Rework B)
**Goal:** The UI always says who is here and what happens next.

**Tasks:**
- [ ] **`lib/roomPhase.ts`**: `waiting | paired | contactAway | contactLeft | reconnecting | ended`, from the ack roster, presence, `participant_joined`, `participant_left`, `ended` and socket state.
  - AC: vitest transition table (≥12 rows). Header status strings exactly as in Appendix B, each with an icon. No element on the idle chat page has computed `animation-iteration-count: infinite`.
- [ ] **`CodeCard`** (Appendix C) pinned above the log while `waiting`, whatever the message count. Share via `lib/share` (Web Share → clipboard + "Link copied" toast → select-text fallback).
  - AC: e2e: after 2 queued messages the card is visible; the code text is selectable (`userSelect !== 'none'`); Share in Chromium shows "Link copied".
- [ ] **Joined moment.** On `participant_joined`, a log row: "Your contact is here. {n} messages sent. Compare safety numbers?" with a Compare button. Announced via the status region.
  - AC: e2e: the row appears on both sides within 3 s; Compare opens the safety dialog.
- [ ] **Tab title**: "Waiting · BRNR" / "Contact joined · BRNR" / "({n}) BRNR" while hidden.
  - AC: e2e asserts `document.title` per phase.
- [ ] **Header** (Appendix C).
  - Code in `--text-sm` mono.
  - Phase line.
  - TTL chip opens the burn explainer and shows "Chat ends at {time}".
  - Verify chip.
  - Delete the peer dot, emoji chips and inline safety modal.
  - AC: `grep -rn '"Connected"' brnr-web/src` = 0; `grep -rn 'SAFETY_EMOJI_SET\|emojis' brnr-web/src/components brnr-web/src/pages` = 0.

**Exit:** deploy; manual walk at 320/390/1440 in both themes.

### Phase 4: Safety, destructive actions, reports (~2.5d)
**Tasks:**
- [ ] **One `SafetyNumberDialog`**: 12 groups in a 4-column grid that collapses to 3 below 18rem. "They match. Mark verified." sets `pin.verifiedAt`. The header chip reads "Not verified" / "Verified by you". Copy from Appendix B.
  - AC:
    - exactly one dialog component is referenced by the chip, the menu and the joined row;
    - Verified survives a reload;
    - vitest: a key change clears it;
    - the 320px dialog has no horizontal scroll.
- [ ] **(D9) Identity change ends the chat** for this browser, via the refusal page.
  - AC: e2e with a mocked mismatching bundle → refusal page, no composer, no "resume" string in the DOM, the queue marked "Not sent".
- [ ] **(D22) Back vs Leave.** The header back arrow goes to Start and keeps the seat. "Leave chat" goes in ⋮ with a confirm.
  - AC: e2e: back → Start → the Return row → rejoin "Encrypted". Leave → confirm → a rejoin attempt shows the ended or not-seated refusal, and the server seat is `left`.
- [ ] **Wipe, Block and Leave dialogs** (D11, D12). Copy from Appendix B. Offline → "Clear this screen". Attributed end screens ("You wiped this chat" / "Your contact wiped this chat"). Leave is secondary-styled, and its copy for session chats warns that the chat ends.
  - AC:
    - e2e: a double-click on the ⋮ "Wipe chat" item doesn't wipe;
    - 3 actions from ⋮ to wiped;
    - offline → dialog stays with the local-clear option;
    - peer offline during the wipe → after reconnect the peer sees "Your contact wiped this chat" and 0 messages;
    - `grep -rn "from both devices" brnr-web/src` = 0.
- [ ] **Report UI.** Builds disclosures via `buildReportDisclosure` (`messageKey` kept in memory next to the plaintext). Preview labels are "You" / "Your contact". `queued`, `pending` and `sendFailed` are excluded. Copy from Appendix B. Message-level "Report" via `Menu`.
  - AC: e2e: the report preview count equals delivered peer + own messages; the server returns `verified:true` for the peer's message.

**Exit:** deploy.

### Phase 5: Accessibility semantics (~2.5d) (#6–#13 remainder, #38, #39)
**Tasks:**
- [ ] **Message log**: `<div role="log" aria-label="Messages" aria-relevant="additions"><ol>` with `<li>`; hidden "You:" / "Your contact:" and the state text; `dir="auto"` and `overflow-wrap:anywhere`; a "Message actions" button (hover, focus-within, always on `hover:none`); Shift+F10 and the ContextMenu key; receipt glyphs (Clock, Check, CheckCheck) in muted.
  - AC:
    - axe 0 violations;
    - `getByRole('log')` contains `getByRole('list')`;
    - the last listitem's accessible text contains "Your contact:";
    - keyboard-only reaches "Report" and "Delete for both";
    - a receipt change adds no log child (MutationObserver).
- [ ] **TypingIndicator** moves outside the log into the `role=status` region: "Your contact is typing".
  - AC: Playwright reads the status text on a typing event.
- [ ] **Start page**: one visible native code `<input>` (mono, `autocapitalize=off`, `spellcheck=false`, `aria-describedby` status, `aria-invalid`); delete `SegmentedCodeInput`; Join always enabled, with an inline error on submit; timer `RadioGroup` (legend "Messages burn after") under Start only.
  - AC: axe 0; with a screen-reader tree query, the status is announced (`role=status`) after an invalid submit.
- [ ] **Connectivity**: neutral banner; boot errors use `probeConnectivity` + the banner copy map; "Back online. Reconnecting to BRNR…" within 30 s of `online`; the chat connection toast is removed.
  - AC: e2e offline→online never shows "may be blocking"; boot with the API routed to abort shows server-down copy.
- [ ] **Forced colors and more contrast** per Appendix A.
  - AC: under `forcedColors:'active'`, `:focus-visible` `outline-color` = Highlight, every bubble has `border-style` ≠ none, and the failed bubble is dashed. Under `contrast:'more'`, `--text-muted` = #CDB8AE / #4F362D.
- [ ] **Reflow.**
  - AC: at 320×640, and at 1280 width with 400% zoom, `scrollWidth <= innerWidth` on Start, Chat (with a 300-char unbroken message), the safety dialog and the drawer.

**Exit:** deploy. measure-runner at 320/390/1440 × light/dark on this state list, each with 0 contrast fails and 0 `spacingOk:false`:
- Start: empty, and with a code error;
- Chat waiting with queued messages;
- paired: sent, received, failed, unreadable, step-3;
- the ⋮ menu and the message menu;
- each dialog;
- a toast;
- the offline banner;
- a refusal page.

### Phase 6: Copy, claims, sharing (~1.5d)
**Tasks:**
- [ ] **`lib/ttlCopy.ts`**: one source for the header chip, burn explainer, Leave dialog, Start helper and empty paired state. "Until you both leave" replaces "This session".
  - AC: vitest for the 4 options; `grep -rn "within 24 hours\|This session" brnr-web/src` = 0 outside `ttlCopy.ts`.
- [ ] **Apply the Appendix B inventory** to the Privacy page, Start, refusal pages, dialogs, banners and toasts. Add the "Not independently audited" line to Start and the Encrypted popover.
  - AC: PR checklist ticks every Appendix B row. `grep -rn '"Ever\.\|throws it away\|Tap to copy\|Oops' brnr-web/src` = 0.
- [ ] **Manifest**: `launch_handler:{client_mode:"focus-existing"}`, `handle_links:"preferred"`, description from `ttlCopy`.
  - AC: `manifest.json` contains both keys.

**Exit:** deploy.

### Phase 7: Ash & Ember finish (~2d)
**Tasks:**
- [ ] **Expiry as material**: the `data-step` 0–3 rule (Appendix A) on sent bubbles, updated by one 60 s interval; "Burns at {time}" visible at step 3.
  - AC: e2e with a clock mock at 92% elapsed → `data-step="3"` and visible "Burns at"; contrast test covers all 8 step values.
- [ ] **Burn moment** (600ms, Appendix C motion) on expiry, view-once, delete-for-both and wipe. Reduced motion → 120ms opacity.
  - AC: Playwright `getAnimations()` on a burning bubble reports duration 600 (no-preference) and ≤120 (reduce).
- [ ] **Accent allowlist** (Appendix A).
  - AC: `grep -rn 'var(--fg)' brnr-web/src` = 0. A Playwright count of elements whose computed `color` or `background-color` equals the accent is ≤2 per view, excluding sent bubbles and the focus ring.
- [ ] **Tell greps, all = 0** in `brnr-web/src`:
  - `gradient-text`, `repeating-linear-gradient`, `emberGlow`, `backdrop-filter|backdropFilter`, `textTransform`, `transition: "all|transition:\s*all`;
  - JSX text `→`/`↓`;
  - the UI emoji `🔥🚫✅💬🔑ⓘ👤🔒` outside `REACTION_EMOJIS`;
  - `" · "` in JSX text;
  - `AmbientBackground`, `OnboardingPage`, `useFocusTrap`.
  - `grep -rnE '#[0-9A-Fa-f]{3,8}\b|rgba?\(' brnr-web/src --include=*.tsx` = 0.
  - AC: a script `scripts/web-tells.sh` runs them all and exits 0; added to `check:all`.
- [ ] **Docs**: a "Web (brnr-web)" section in `docs/design-system.md` (roles, allowlist, motion, component rules → points to `index.css`/`ui.css`); mobile sections marked "paused".
  - AC: no "≥ 3:1" next to text in the doc.

**Exit:** deploy. A `/loupe` re-run on web (informational) recorded in `docs/reviews/`.

### Phase 8: PWA return path and close-out (~1d)
**Tasks:**
- [ ] **(D17) Return list on Start** from local seats.
  - AC:
    - e2e in standalone emulation: join → Start shows a row without the code → tap → "Encrypted";
    - the startup network log has no availability or hello calls;
    - a clock past `chatEndsAt` → the row is gone and IndexedDB has 0 keys for that chat.
- [ ] **Full re-verification**: measure-runner state list, `09-lifecycle.spec.ts`, and the Phase 0 curl/lsof checks against production.
  - AC: results appended to `docs/reviews/loupe-web-2026-10-27/report.md` "Remediation" section, 0 Blockers.

**Total ≈ 23 working days** (P0 2 · P1 3 · P2 6 · P3 2.5 · P4 2.5 · P5 2.5 · P6 1.5 · P7 2 · P8 1).

## 🧪 Testing Strategy
- **Unit (vitest, brnr-web):**
  - `messageMerge`, `roomPhase`, `ttlCopy`, `chatCode`/`normalizeChatCode`, `share`;
  - token single-flight;
  - queue rules;
  - view-once gating;
  - skew-adjusted expiry;
  - per-chat identity store (fake-indexeddb);
  - `contrast.test.ts`.
- **Unit and integration (jest, brnr-api, real Redis from docker-compose):**
  - throttler per IP;
  - WS rate;
  - Lua seat, grace and end concurrency;
  - create and availability limits;
  - hello order and no-write-before-check;
  - sync shape and server timestamps;
  - Leave, grace and block;
  - verified reports;
  - log redaction.
- **E2E (Playwright, 2–3 contexts):**
  - `09-lifecycle.spec.ts` (Phase 2);
  - `07-accessibility.spec.ts` extended (keyboard message actions, axe on every page and dialog, forced colors, reflow);
  - existing specs updated for the deleted onboarding and the new routes.
  - Run against `dist-e2e` on :4175 + the local API with `JWT_ACCESS_TTL_SEC=60` and `SESSION_GRACE_SEC=5`.
  - A request-URL audit runs in every spec (no 12-char code in any URL).
- **Measurement:** measure-runner state list at phase exits 1, 5 and 7; 0 contrast fails is a gate.
- **Rollout:** one PR per phase to main. Deploy order contracts → API → web (`pm2 restart brnr-api`, then `npm -w brnr-web run build`).
- **Rollback:** `git revert` the phase PR, rebuild, restart. There are no users, so no data migration in either direction.

## ⚙️ Operations
- **Metrics:**
  - `brnr_seat_claim_total{result}`;
  - `brnr_chats_created_total`;
  - `brnr_chat_end_total{reason}`;
  - `brnr_report_items_total{verified}`;
  - `brnr_rate_limited_total{route}`.
- **Logs:** `cid` only; no raw codes or chatIds; logrotate retain 2 days (stated on the Privacy page).
- **Runbook (MAINTENANCE.md):**
  - deploy order;
  - "build = deploy";
  - env meanings (`SESSION_GRACE_SEC`, `JWT_ACCESS_TTL_SEC`, `JWT_REFRESH_TTL_SEC`);
  - bind addresses;
  - how to read `brnr:grace` if chats don't end.
- **New failure modes:**
  - The grace sweep stops if the API is down; overdue chats end on the next sweep or hello.
  - The Lua scripts load at boot; a failure is fatal at start, by design.

## ❓ Open Questions
None. Every v1 question and every review conflict is resolved in the Decision Log (D1–D21). New questions found during execution go to `docs/reviews/loupe-web-2026-10-27/report.md` under "Remediation notes" and are decided before the phase exits.

---

## Appendix A — Tokens (all ratios computed with loupe `contrast.py`; tints pre-composited)

```css
:root{color-scheme:light dark}  [data-theme=light]{color-scheme:light}  [data-theme=dark]{color-scheme:dark}
/* JS sets data-theme only for explicit Light/Dark; "System" (default, first) removes it */
```

| Token | Dark | Light | More-contrast D / L | Forced colors | Use | Verified ratios (D / L) |
|---|---|---|---|---|---|---|
| `--bg` | #0D0B0A | #FAF5F2 | same | Canvas | page, header, drawer | — |
| `--panel` | #161210 | #F2EBE6 | same | Canvas + 1px transparent border | cards, dialog, toast, received bubble, field | — |
| `--panel2` | #1E1713 | #E8DDD8 | same | Canvas | menus, nested blocks, neutral banners | — |
| `--panel-hover` | #2A201B | #E2D6D0 | same | Highlight (menu items) | hover/focus on panel2 | — |
| `--text-primary` | #F5EDE8 | #1E1410 | same | CanvasText | all paragraphs | ≥13.07 / ≥12.58 on every surface |
| `--text-muted` | #A88D80 | #6B4E44 | #CDB8AE / #4F362D | CanvasText | one-line meta only | bg 6.35/6.94 · panel2 5.72/5.63 · hover 5.14/5.28 |
| `--border` | #2D201A | #E0C8BF | = border-control | — | decorative dividers only | n/a |
| `--border-control` | #86695C | #8C6E62 | #A88D80 / #6B4E44 | ButtonBorder | inputs, toggle-off, secondary button, queued bubble | panel 3.71/3.94 · panel2 3.53/3.49 |
| `--accent` | #FF5C3A | #A8361B | #FF5C3A / #8C2D17 | Highlight / LinkText / ButtonText | allowlist only | as text: bg 6.40/6.05 · panel2 5.76/4.91 |
| `--accent-hover` | #FF7452 | #8C2D17 | — | ButtonFace | primary hover | on-accent 7.36/8.39 |
| `--on-accent` | #0D0B0A | #FFFFFF | same | ButtonText | primary label/icon, toggle-on thumb | 6.40 / 6.55 (dark APCA Lc 47: allowed only for 1–3-word 600-weight labels) |
| `--accent-tint` | rgba(255,92,58,.12) | rgba(168,54,27,.12) | transparent | none | pressed view-once toggle only; never on panel2 | — |
| `--bubble-mine` (step 0) | #9A3119 | #A8361B | #8C2D17 | Canvas + border | sent bubble | on-bubble 6.42 Lc 78.8 / 6.55 |
| `--bubble-mine-1` | #823B2B | #964935 | same | Canvas | ≤50% time left | 6.96 / 6.36 |
| `--bubble-mine-2` | #694137 | #825649 | same | Canvas | ≤25% | 7.53 / 6.22 |
| `--bubble-mine-3` (ash) | #4E4440 | #6B605A | same | Canvas | ≤10% | 8.16 / 6.09 |
| `--on-bubble-mine` | #F5EDE8 | #FFFFFF | same | CanvasText | text in sent bubbles | above |
| `--danger` | #FF94B4 | #8E1F4F | #FFB3C8 / #74183F | CanvasText (icon + word carry meaning) | destructive, errors, failed-bubble border | bg 9.49/7.89 · panel2 8.55/6.41; ΔE vs accent 15.4/10.9 |
| `--danger-tint` | rgba(255,148,180,.12) | rgba(142,31,79,.12) | transparent | none | danger button, identity banner | — |
| `--success` | #30D158 | #186A32 | #30D158 / #0F4F24 | CanvasText + icon | "Verified by you" chip only | bg 9.71/6.17 · panel2 8.75/5.01 |
| `--overlay` | rgba(0,0,0,.68) | rgba(30,20,16,.45) | same | `::backdrop` | dialog backdrop | — |
| `--selection` | rgba(255,92,58,.30) | rgba(168,54,27,.20) | — | Highlight | `::selection`; in sent bubbles, invert to on-bubble/bubble | — |

**Rules:**
- Tints sit only on `--bg` or `--panel`.
- No muted text on a tint over panel2.
- Paragraphs always `--text-primary`.
- Disabled = muted text + `--border`, no opacity.
- No box-shadow focus rings.
- In forced colors, every card, bubble, menu, dialog and toast has a 1px transparent border.

**Accent allowlist** (anything else in ember is a bug):
1. wordmark;
2. one primary CTA per view;
3. enabled send;
4. sent bubbles steps 0–2;
5. the live code in a waiting CodeCard;
6. focus ring, toggle-on track, `accent-color`;
7. pressed view-once toggle.

**Expiry steps:** with f = time left ÷ ttl, f > .5 → 0, ≤ .5 → 1, ≤ .25 → 2, ≤ .1 → 3. Session chats use chat time left ÷ 24h.

**Type:**

| Token | Size / line-height | Role |
|---|---|---|
| `--text-xs` | .75rem / 1rem | time, receipts, counters |
| `--text-sm` | .875rem / 1.25rem | helper, menus, banners, section labels (600, sentence case) |
| `--text-base` | 1rem / 1.5rem | body, messages, inputs, buttons |
| `--text-lg` | 1.25rem / 1.75rem | dialog titles (600) |
| `--text-xl` | 1.75rem / 2.25rem | page titles, CodeCard code (mono 500, +0.08em) |
| `--text-display` | clamp(2.75rem, 1.75rem + 4vw, 4.5rem) / 1 | wordmark only (Plus Jakarta 800, solid `--accent`, `<h1>` on Start and the boot screen only) |

- Tracking −0.03em display, −0.01em xl.
- Mono only for codes and safety digits. Safety digits use `clamp(1rem, 4.5vw, 1.25rem)`.

**Motion:**
- `--motion-micro: 120ms`: colour, border and background only.
- `--motion-panel: 200ms`: enter; exit 120ms.
- `--motion-burn: 600ms`.
- `--ease-out: cubic-bezier(.22,1,.36,1)`; `--ease-in: cubic-bezier(.4,0,1,1)`.
- No overshoot. Spinners appear only after 1 s.
- Reduced motion: opacity only, burn = 120ms fade.

## Appendix B — Copy inventory (BRNR voice; every string verified against planned behaviour)

| Surface | String |
|---|---|
| Start tagline | "Two people. One code. Gone within a day." |
| Start helper (ttlCopy) | "Messages burn {1 hour/4 hours/24 hours} after they're sent." / "Gone 10 minutes after you've both left, or when the chat ends at {time}." |
| Start audit line | "End-to-end encrypted. Not independently audited." |
| Share warning (CodeCard) | "Anyone with this link can join until your contact does. Send it to one person." |
| CodeCard status | "Waiting for your contact. Send them the link." (session chats add "Keep this tab open until they join.") |
| Composer placeholder (waiting) | "Write now. It sends to whoever joins with your link first." |
| Queued bubble meta | "Sends when they join" |
| Failed bubble meta | "Not sent" + [Retry] [Delete] |
| Unreadable collapse | "{n} earlier messages can't be shown in this tab." |
| Joined row | "Your contact is here. {n} messages sent. Compare safety numbers?" |
| Header phases | "Waiting for your contact" · "Encrypted" · "Your contact stepped away" · "Your contact left this chat" · "Reconnecting…" |
| Header chips | "Ends in {h} h {m} min" (name adds "(at {time})"; narrow screens show just the time left) · "Not verified" / "Verified by you" *(audit Phase 7)* |
| Safety dialog | "Read these 12 groups to your contact on a call or in person. If every group matches, no one is sitting between you." Button: "They match. Mark verified." |
| View once banner | "View once: their BRNR deletes it 2 seconds after it shows on their screen. They could still screenshot it." |
| Sender view-once meta | "Not opened yet" → "Burned" |
| Wipe dialog (online) | Title "Wipe this chat?" · "Deletes this chat from our server now, and from your contact's screen if their BRNR is open. Copies or screenshots they made stay. You can't undo this." · [Cancel] [Wipe chat] |
| Wipe dialog (offline) | "Can't reach BRNR, so the server copy stays until it burns at {time}." · [Cancel] [Clear this screen] |
| Wiped refusal | "You wiped this chat" / "Your contact wiped this chat" · "Every message is gone from our server." · [Start a new chat] |
| Block dialog | "Closes this chat for both of you. No one can rejoin with this link. Messages still burn on their timer." · [Cancel] [Block chat] |
| Leave dialog | Title "Leave this chat?" · "You can't come back to it after leaving." + (contact already left) "Every message burns now." / (session chat, contact still here) "It ends when your contact leaves too, or 10 minutes after they go." · [Stay] [Leave chat] |
| Back arrow (header) | accessible name "Back to start". The chat stays in "Your open chats" |
| Identity-change refusal | "Your contact's keys changed. In BRNR that only happens if someone swapped in their own keys, so this chat is closed. Start a new chat and compare safety numbers." |
| Not found | "No chat with that code. Check it with your contact." |
| Full | "This chat already has two people." · [Start a new chat] |
| Not seated / mismatch | "This chat is tied to the browser you joined it in. Open it there." |
| Other tab | "This chat is open in another tab." · [Use it here] / "Moved to another tab." |
| Ended | "This chat burned." (reason line: "Its time ran out." / "You both left." / "You were both away for 10 minutes." (absent, session grace; Phase 2) / "Your contact left and the timer ran out.") · blocked: "You blocked this chat" / "Your contact blocked this chat" · "No one can rejoin with this link." |
| Report | "This sends the messages below to BRNR as readable text. We check that your contact really sent them. Your contact isn't told. We keep reports for 30 days." |
| Privacy | "No email or phone number. A nickname only if you set one." · "Each chat gets its own keys in this browser; they're deleted when the chat ends." · "Server logs keep chat activity for 2 days, without chat codes." · "Reports are kept for 30 days." · "Encrypted messages stay on our server until they burn: at most 24 hours." |
| Reconnect | "Back online. Reconnecting to BRNR…" · "Can't reach BRNR. Trying again in {n} s." |
| Daily limit | "BRNR has hit its daily request limit, so chats can't connect. It opens again at {time}." |
| Return list | "This browser remembers chats you're still in until they end. Chats opened in Safari stay in Safari." |
| Outdated | "BRNR updated. Reloading…" |

## Appendix C — Component spec (summary; details in `docs/reviews/loupe-web-2026-10-27/plan-review-ui.md`)

| Component | Spec |
|---|---|
| Button | primary accent / on-accent 600, hover `--accent-hover`, no scale/filter/shadow; secondary transparent + `--border-control`; text underline; danger = danger-tint + danger + icon; `aria-busy` loading keeps focus; min 2.75rem; wraps |
| Dialog | native `<dialog>` `showModal()`; Escape via `cancel`; backdrop click; centred ≥40rem, bottom sheet below; `returnFocus`; Cancel autofocus on destructive; no toasts while open |
| Menu | Popover `auto`; trigger-rect positioning, flips; hides on log scroll/resize; `role=menu`, arrows/Home/End; destructive group last after a separator; message menu = 5 reaction buttons (44, named) + Copy text + Report/Delete for both |
| Toast | single `role=status` container below the header; ≥5 s; pause on hover/focus; confirmations only ("Link copied") |
| Toggle | `input type=checkbox role=switch` over the track; off = border-control outline, muted thumb; on = accent track, on-accent thumb; thumb `inset-inline-start` 120ms |
| RadioGroup | fieldset/legend; visible native radios in label chips (panel + border-control, min 2.75rem) |
| ChatHeader | 56px, bg, no blur; back "Back to start" (mirrored, keeps the seat; D22); ⋮ menu holds Safety number · Settings · Report · Leave chat · Block chat · Wipe chat (the last three after a separator); mono code; phase line icon+text; TTL chip → burn explainer; Verify chip ≥24px; Share + ⋮ at 44 |
| CodeCard | panel + border; "Your code"; mono xl accent selectable; primary "Share link", secondary "Copy code"; status line; burned state = muted mono line-through + "Burned" |
| MessageBubble | `<li>`; max `min(75%,32rem)`; radius 18 / 5px logical tail; 1rem/1.5; meta on page bg; states per Decision table (queued outline, failed dashed danger, unreadable panel2 italic muted) |
| Composer | no quick replies; view-once toggle 44 `aria-pressed`; field panel + border-control, ring on `:focus-within`; send 44 (enabled accent / disabled outline); counter `.num` muted → danger "N left" at ≤20; disabled only for `ended`/identity-closed |
| Banners | neutral (panel2, info icon) / danger (danger-tint, block-end danger border, ShieldAlert); not dismissible when danger |
| ChatRefusal | h1 xl focused on mount; burned code; one primary "Start a new chat" |
| SettingsDrawer | Dialog variant drawer at inset-inline-end; Appearance (System first/default), Privacy (read receipts), This chat (nickname, only in chat), About |
| Deleted | OnboardingPage, AmbientBackground, SegmentedCodeInput, quick replies, Modal + useFocusTrap, public/sw.js, peer dot, emoji chips |

## Appendix D — Execution protocol (one phase per session)

**State lives in git, not in chat.** Each session reads three things:
- this plan;
- `docs/reviews/loupe-web-2026-10-27/phase-log.md`;
- the review notes.

Each session ends by:
- ticking the phase's checkboxes here;
- appending a phase-log entry;
- committing and pushing;
- printing the next phase's prompt from the template below.

**Rules for every phase session**
1. Work on `main`. Run `git pull --ff-only` first. The tree must be clean; if it isn't, stop and report.
2. **`npm -w brnr-web run build` is a live deploy.** Run it only at step 6 below. While developing:
   - test the web build with `npm -w brnr-web exec -- vite build --outDir dist-e2e && npm -w brnr-web exec -- vite preview --outDir dist-e2e --port 4175`;
   - run the local API with short TTLs (`JWT_ACCESS_TTL_SEC=60 SESSION_GRACE_SEC=5`) on a spare port. The PM2 API on :3000 is production. The command is in `DEVELOPMENT.md` once Phase 0 lands.
3. `brnr-mobile` is out of scope. Never edit it and never keep compatibility with it.
4. There are no active users, so there are no compat shims or migrations. Delete old wire fields outright.
5. Decisions D1–D23 stand. If code reality contradicts one:
   - decide with reasoning (the owner granted autonomy);
   - record it in the phase log under "Deviations";
   - update the Decision Log here.
   Never silently skip an AC.
6. Line numbers in this plan date from commit `9f40d59`. Re-locate by symbol, not by number.

**Session steps**
1. **Orient.**
   - Read: the phase section; the Decision Log; Appendices A–C where relevant; the phase log; the review files named by the phase's tags (P-*, S-*, U-*).
   - Verify every assumption the phase makes against the current code, and list any drift.
2. **Implement** each task test-first: write the failing test that proves the AC, then make it pass. Keep diffs minimal, and use `ponytail:` comments for deliberate ceilings.
3. **Adversarial review** of the full phase diff.
   - Spawn independent reviewers in parallel. They don't see each other's reasoning, and each gets the plan section, decisions and diff:
     - (a) correctness and concurrency;
     - (b) security;
     - (c) UI, accessibility and copy, when the phase touches UI.
   - Verify every finding against the code before acting, then fix the confirmed ones.
   - Re-run the reviewers once on the fix diff.
4. **Automated checks:** `npm run check:all` green, plus the phase's jest, vitest and Playwright suites against the local stack.
5. **Manual verification.**
   - Run every AC command or test yourself and record its literal output (abbreviated) in the phase log.
   - For UI phases, drive two or more real browser contexts through the phase's flows with Playwright MCP at 390 and 1440 in light and dark.
   - Screenshots go to `.playwright-mcp/phase-N/`, which is untracked.
6. **Deploy (phase exit only).**
   - Contracts: `npm run build:contracts`.
   - API: build, then `pm2 restart brnr-api`.
   - Web: `npm -w brnr-web run build`.
   - Then run the phase's exit checks against production (`https://brnr.ashwinsathian.com`, the API, curl and lsof checks), including the two-browser smoke test.
7. **Record.**
   - Tick the checkboxes in this plan.
   - Append the phase-log entry, using its template: done, deviations, AC evidence, review findings fixed or rejected, follow-ups for later phases.
8. **Commit and push.** Use conventional commits, grouped logically (one or a few commits per phase). Pre-commit runs `npm test`, and pre-push builds the API. Push `main`.
9. **Hand off.** Print the next phase's prompt, which is the template below filled in for N+1, with any carry-over notes from the phase log appended. If N was 8, print the final summary instead.

**Prompt template.** Copy verbatim and replace `{N}`, `{NAME}` and `{CARRY}`:

```
Execute Phase {N} ({NAME}) of PLAN-web-loupe-remediation.md in /Users/ashwinsathian/Documents/Personal/brnr.

Follow Appendix D of the plan exactly: orient → implement test-first → adversarial review (parallel independent reviewers, verify every finding, fix, re-review) → check:all + phase suites → manual verification with literal evidence (Playwright MCP, multiple browser contexts for UI) → deploy at phase exit → tick checkboxes + append docs/reviews/loupe-web-2026-10-27/phase-log.md → commit and push to main → print the Phase {N+1} prompt from the Appendix D template.

Constraints: work directly on main; `npm -w brnr-web run build` is a live deploy, so only at phase exit; brnr-mobile out of scope; no compat shims (no users); Decisions D1–D23 stand unless code proves one wrong. In that case decide, log it under Deviations, and update the Decision Log. You have full autonomy; don't stop to ask unless an action is destructive outside this repo and its own services.

Carry-over from previous phases:
{CARRY}
```

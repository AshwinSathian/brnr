# BRNR Overhaul Implementation Plan

**Created:** 2026-06-24  
**Author:** Engineering Manager (Claude)  
**Status:** 🔴 NOT STARTED → update each item as work progresses  
**Branch:** `main`

> **Purpose:** This is the single source of truth for the BRNR product overhaul. It contains every task, its rationale, the exact files to change, and what "done" looks like. If work is interrupted, resume from the first unchecked item under "In Progress" or the next unchecked item in the current sprint.
>
> **When all items are checked:** Run the verification checklist in [§ Final Verification](#final-verification), then delete this file and commit the deletion. Do not leave this document in the repo after work is complete.

---

## Progress Legend

- `[ ]` — Not started  
- `[~]` — In progress (replace with your name/date: `[~ ashwin 2026-06-24]`)  
- `[x]` — Complete and verified  
- `[!]` — Blocked — note reason inline  
- `[✓]` — Already done (found in code pre-overhaul, verified, no change needed)

---

## Pre-flight: Verified Already Done

These items were surfaced in the overhaul plan but confirmed complete in the existing codebase. No code changes needed — listed for full traceability.

- `[✓]` **Prekey bundles persist in Redis** — `brnr-api/src/chat/prekey-bundle.repo.ts` already uses `RedisService.setJsonEx` / `getJson` with 30-min TTL. Nothing to do.
- `[✓]` **Matchmaking disconnect calls `leaveQueue`** — `matchmaking.gateway.ts:109-123` `handleDisconnect` always calls `this.matchmaking.leaveQueue(userId)`. Queue-stuck bug is already prevented.
- `[✓]` **Share-link server endpoint exists** — `GET /c/:chatId` in `share-link.controller.ts` renders a deep-link HTML page. Needs enhancement (OG tags, web fallback), not creation.
- `[✓]` **`?c=` deep-link param handled in web** — `StartPage.tsx:217-222` reads `URLSearchParams` and auto-joins on load. Works today.
- `[✓]` **PWA mobile meta tags in `index.html`** — `apple-mobile-web-app-capable`, `mobile-web-app-capable`, `theme-color` are all set.
- `[✓]` **Composer has no media attachment UI** — `Composer.tsx` is clean. No attachment button exists.

---

## Sprint 1 — Security & Dead Code Removal

**Goal:** Remove attack surface, harden the protocol, ship nothing broken.  
**Estimated effort:** 1–2 focused days.

---

### S1 · Remove All Media Wiring

**Why:** The product decision is no media/file sharing. Dead API surface = unnecessary attack surface. Removes ~200 lines of code and the `ScheduleModule` dependency that media adds.

**Scope: brnr-api**

- `[ ]` Delete `brnr-api/src/media/` directory entirely (5 files):
  - `media.controller.ts`
  - `media.module.ts`
  - `media-store.service.ts`
  - `media-redis-keys.ts`
  - `dto.ts`

- `[ ]` In `brnr-api/src/app.module.ts`:
  - Remove `import { MediaModule } from './media/media.module';`
  - Remove `MediaModule` from the `imports: [...]` array

- `[ ]` In `brnr-api/src/main.ts`:
  - Remove the comment `// Raise limit to accommodate base64-encoded encrypted media blobs (~6 MiB).`
  - Change `express.json({ limit: '6mb' })` → `express.json({ limit: '1mb' })`
  - Change `express.urlencoded({ extended: true, limit: '6mb' })` → `express.urlencoded({ extended: true, limit: '1mb' })`
  - The `bodyParser: false` option in `NestFactory.create` and the custom express setup can remain (it's fine to keep 1MB limit explicitly set)

**Scope: brnr-contracts**

- `[ ]` Delete `brnr-contracts/src/rest/media.dto.ts`
- `[ ]` In `brnr-contracts/src/index.ts`:
  - Remove `export * from "./rest/media.dto";`

**Scope: brnr-web**

- `[ ]` Delete `brnr-web/src/mediaUtils.ts`
- `[ ]` Search for any import of `mediaUtils` or `parseMediaBody` or `MediaPayload` across `brnr-web/src/`:
  ```bash
  grep -r "mediaUtils\|parseMediaBody\|MediaPayload\|_brnrMedia" brnr-web/src/
  ```
  Remove any references found.
- `[ ]` Search for any import of `media.dto` types in web:
  ```bash
  grep -r "BrnrMedia\|BRNR_MEDIA\|MEDIA_MAX" brnr-web/src/
  ```
  Remove any found.

**Verification:**
```bash
# Build must pass with no TypeScript errors
npm -w brnr-api run build
npm -w brnr-contracts run build
npm -w brnr-web run build
# No reference to media should remain
grep -r "media" brnr-api/src/ --include="*.ts" | grep -v "// " | grep -v "test"
grep -r "media" brnr-contracts/src/ --include="*.ts"
```

---

### S2 · Enhance Share-Link Page (OG Tags + Web Fallback)

**Why:** The `GET /c/:chatId` endpoint exists but the HTML it renders has no Open Graph tags (so WhatsApp/iMessage won't preview it) and no web fallback link (so a user without the mobile app is stuck). The web app already handles `?c=<chatId>` in `StartPage.tsx` — we just need the share page to point to it.

**Scope: brnr-api** — `share-link.controller.ts`

- `[ ]` Update the HTML template in `getShareLink()` to:
  1. Add Open Graph meta tags (title, description, og:image if we have one)
  2. Add Twitter Card meta tags
  3. Add a "Open in browser" link pointing to `https://brnr.ashwinsathian.com/?c=${chatId}`
  4. Keep the existing deep-link logic for mobile app users

  Specific changes to the HTML string:
  ```html
  <!-- Add inside <head>, after existing meta tags: -->
  <meta property="og:title" content="Join me on BRNR" />
  <meta property="og:description" content="Encrypted conversation — no account needed. Expires automatically." />
  <meta property="og:url" content="https://brnr.ashwinsathian.com/c/${chatId}" />
  <meta name="twitter:card" content="summary" />
  <meta name="twitter:title" content="Join me on BRNR" />
  <meta name="twitter:description" content="Encrypted conversation — no account needed." />

  <!-- Add a "web fallback" link alongside the app deep-link button: -->
  <a href="https://brnr.ashwinsathian.com/?c=${chatId}" style="background:#333;">Open in browser</a>
  ```

  Note: The web URL (`https://brnr.ashwinsathian.com`) is hardcoded in the share-link HTML. If `WEB_BASE_URL` is not yet an env var, hardcode it for now and add a TODO comment. The API URL and web URL are different hostnames via Cloudflare Tunnel.

**Verification:**
- Open `https://brnr.ashwinsathian.com/c/test12345abc` in a browser → should see share page with "Open in browser" link
- "Open in browser" link should route to `https://brnr.ashwinsathian.com/?c=test12345abc`
- That URL should auto-join the chat room

---

### S3 · Rate-Limit Prekey Bundle Requests

**Why:** `chat:prekey_bundle_request` currently has no rate limit. A malicious client could spam this event to cause in-memory/Redis pressure. Given prekey bundles are now in Redis, this is a secondary concern, but still a good defensive measure.

**Scope: brnr-api** — `brnr-api/src/chat/chat.gateway.ts`

- `[ ]` Find the `@SubscribeMessage(ChatEvents.PrekeyBundleRequest)` handler (or equivalent event name — check `chat.events.ts` for exact string).
- `[ ]` Add a rate-limit check before processing: max 10 requests per 30 seconds per participant (use the existing `wsAllow` pattern already in `matchmaking.gateway.ts`).
- `[ ]` If `chat.gateway.ts` doesn't already have a `wsAllow` helper, copy the pattern from `matchmaking.gateway.ts:127-159`.

**Verification:**
- Manually calling the event 11 times in <30s on a test connection should return a `chat:error` with `code: "RATE_LIMITED"` on the 11th call.

---

### S4 · Nonce on `panic_wipe`

**Why:** `chat:panic_wipe` is irreversible. A replayed WebSocket message (from a network replay or a compromised connection) could destroy an active conversation. Adding a one-time nonce prevents idempotent replay.

**Scope: brnr-contracts** — `brnr-contracts/src/ws/chat.types.ts`

- `[ ]` Add a `nonce?: string` field to the `PanicWipePayload` type (or whatever the send payload type is for `panic_wipe`). If no type exists, define one.

**Scope: brnr-api** — `brnr-api/src/chat/chat.gateway.ts`

- `[ ]` In the `panic_wipe` handler:
  - If `payload.nonce` is present, check Redis: `GET brnr:panic_nonce:{chatId}:{nonce}`
  - If key exists → reject with `chat:error { code: 'NONCE_REUSED' }`
  - If key does not exist → store it: `SET brnr:panic_nonce:{chatId}:{nonce} 1 EX 86400` (24h expiry is sufficient)
  - Proceed with wipe

**Scope: brnr-web** — wherever `panic_wipe` is emitted (check `ChatPage.tsx` or `useChatSession.ts`)

- `[ ]` Generate a nonce before emitting: `const nonce = crypto.randomUUID()` and include in payload.

**Verification:**
- Trigger a panic wipe → conversation wipes normally.
- Attempt to replay the same payload with the same nonce within 24h → `NONCE_REUSED` error, no second wipe.

---

### S5 · Redis AOF Configuration

**Why:** Redis is currently in-memory only. A machine restart (power outage, kernel panic, macOS crash) wipes all active chat state: messages, matchmaking queue, device tokens. AOF with `appendfsync everysec` provides 1-second durability with negligible performance cost.

**Scope: Redis configuration** — find and update `redis.conf` (or the Redis startup command in PM2 config).

- `[ ]` Locate how Redis is started:
  ```bash
  # Check PM2 ecosystem config
  cat brnr-api/ecosystem.config.cjs
  # Check if a redis.conf exists
  find ~ -name "redis.conf" -not -path "*/node_modules/*" 2>/dev/null
  ```
- `[ ]` Add to `redis.conf` (or add `--appendonly yes --appendfsync everysec` to the Redis start command):
  ```
  appendonly yes
  appendfsync everysec
  ```
- `[ ]` Restart Redis and verify:
  ```bash
  redis-cli CONFIG GET appendonly
  # Should return: appendonly, yes
  ```

**Note:** If Redis is started via Homebrew service, update `/usr/local/etc/redis.conf` or `/opt/homebrew/etc/redis.conf` (Apple Silicon).

**Verification:**
```bash
redis-cli CONFIG GET appendonly
# Expected: ["appendonly", "yes"]
redis-cli CONFIG GET appendfsync
# Expected: ["appendfsync", "everysec"]
```

---

### S6 · Abuse Reporting Event

**Why:** Anonymous doesn't mean unaccountable. Without any reporting surface, BRNR has zero recourse for abuse. This adds the minimum: a one-way signal that something happened, stored server-side without reading message content.

**Scope: brnr-contracts** — `brnr-contracts/src/ws/chat.events.ts` and `chat.types.ts`

- `[ ]` Add event name: `ChatEvents.ReportConcern = 'chat:report_concern'`
- `[ ]` Add payload type:
  ```typescript
  export type ReportConcernPayload = {
    chatId: string;
    category: 'SPAM' | 'THREATENING' | 'INAPPROPRIATE' | 'OTHER';
  };
  ```

**Scope: brnr-api** — `brnr-api/src/chat/chat.gateway.ts`

- `[ ]` Add `@SubscribeMessage(ChatEvents.ReportConcern)` handler:
  - Validate payload (chatId + category)
  - Rate-limit: max 3 reports per user per chat
  - Store in Redis: `RPUSH brnr:reports:{chatId} <JSON with timestamp, category>` with `EXPIRE 604800` (7 days)
  - Log: `this.logger.warn('chat_concern_reported', { chatId, category })`
  - Emit back: `chat:report_ack { ok: true }`
  - **Never store or log any message content**

**Scope: brnr-web** — UI to be added in Sprint 2 (P10 Error States) as a "Report" option in the settings drawer.

**Verification:**
- Emit `chat:report_concern` with valid payload → `chat:report_ack { ok: true }` received
- Check Redis: `LRANGE brnr:reports:{chatId} 0 -1` → contains the report JSON

---

## Sprint 2 — Product Heart

**Goal:** Make BRNR feel like a real, opinionated product with a clear identity.  
**Estimated effort:** 3–5 focused days.

---

### P1 · Share Room: "Copy Link" Button in StartPage

**Why:** Sharing exists on the server (via `/c/:chatId`) but there is zero UI to surface it. After a user creates or copies a chat code, they should be one tap away from a shareable link. This is the #1 viral mechanic.

**Scope: brnr-web** — `brnr-web/src/pages/StartPage.tsx`

- `[ ]` After a room is created via `handleNew()` (which calls `onJoin(id, ttl)` and navigates away), the share link opportunity is missed. Change the flow:
  - When user taps "Start new chat", generate `id` and **show a confirmation step** before navigating:
    - Display the chat code
    - Show a "Copy link" button that copies `https://brnr.ashwinsathian.com/c/${id}` to clipboard
    - Show a "Enter chat →" button that navigates to the chat
    - Auto-navigate after 5 seconds if user doesn't interact (with a countdown)
  - Alternatively (simpler): navigate immediately but after join, show a floating "Share room" chip in the chat header (see P3 for chat header work — can combine).

- `[ ]` Add a "Share" or "Copy link" button to the code input section as well — when a valid 12-char code is entered and available, show a copy-link button: `🔗 Copy invite link`

- `[ ]` Copy link implementation:
  ```typescript
  async function copyShareLink(chatId: string) {
    const url = `https://brnr.ashwinsathian.com/c/${chatId}`;
    await navigator.clipboard.writeText(url);
    // Show toast: "Link copied!"
  }
  ```

**Verification:**
- Create a new room → copy link → paste in new browser tab → should auto-join that room

---

### P2 · Restructure Start Page — Random Match as Hero

**Why:** Random match is BRNR's most unique differentiator. Currently it's a secondary button hidden behind a `prefs.randomChatAvailable` flag. It should be the primary CTA, always visible, with opt-in happening on first tap (not buried in settings).

**Scope: brnr-web** — `brnr-web/src/pages/StartPage.tsx`

- `[ ]` Move random match out of the `prefs.randomChatAvailable` conditional. Always show it.
- `[ ]` Make it the first and visually dominant element below the logo — a full-width, high-contrast button:
  ```
  🔥 Meet a stranger
  "Drop into an encrypted random conversation"
  ```
- `[ ]` Handle opt-in at click-time: if `!prefs.randomChatAvailable`, show an inline prompt:  
  *"Enable random chat to be matched with strangers. You can turn it off anytime."*  
  With [Enable + Go] and [Cancel] options. Enabling sets the pref AND navigates to `/match`.
- `[ ]` Move "Start new chat" and "Join with code" below the random match button, using a visual separator.
- `[ ]` Visual design guidance:
  - Hero button: full-width, uses `var(--fg)` gradient background (the ember/flame color), white text, larger font
  - The flame icon should precede the text
  - Subtle "find someone new" subtext below

**Verification:**
- Cold-load the app → random match button is the first visible action below the logo
- Tapping it when opt-in is false → shows inline prompt, not an error

---

### P3 · Redesign Onboarding — 3 Trust-Building Screens

**Why:** The current onboarding is generic. In 15 seconds, a first-time user must understand WHY to use BRNR. The redesign does this in three tight screens: value proposition, how it works, and your identity fingerprint (priming them for the safety code concept they'll see in chat).

**Scope: brnr-web** — `brnr-web/src/pages/OnboardingPage.tsx`

- `[ ]` Screen 1 — "Your words. Nowhere else."
  - Large headline (gradient text)
  - Subhead: *"No account. No logs. No servers that know what you said."*
  - Tiny: *"Open source · Zero PII"*
  - CTA: "Let's go →"

- `[ ]` Screen 2 — "How it works"
  - Three icon + label rows (keep it to 3, tight spacing):
    - 🔥 **Ephemeral** — Messages expire. Conversations don't last forever.
    - 🔒 **Encrypted** — Only you and your peer can read messages. Not even us.
    - 👤 **Anonymous** — No email, phone, or name. Ever.
  - CTA: "Got it →"

- `[ ]` Screen 3 — "Your identity"
  - Import `getOrCreateIdentity` from `../crypto/webE2ee`
  - Derive and display a 6-emoji fingerprint from the identity sign public key (see Safety Code section below for derivation)
  - Copy: *"This is your cryptographic fingerprint. When you connect with someone, match these emojis out of band to confirm you're not being intercepted."*
  - Tiny: *"Lives only in this browser session — gone when you close the tab."*
  - CTA: "Start chatting →" → sets `onboardingCompleted = true`, navigates to `/`

- `[ ]` Add slide-based navigation between screens (prev/next dots indicator)
- `[ ]` Persist completed state as now (`setOnboardingCompleted(true)`)

**Verification:**
- First visit → all 3 onboarding screens appear in order
- Screen 3 shows an emoji fingerprint that matches what is shown in the chat header safety code
- After completion → lands on StartPage

---

### P4 · Safety Code Display — 6-Emoji Fingerprint

**Why:** TOFU (Trust On First Use) is implemented in the crypto layer but completely invisible to the user. Without a visible fingerprint, a first-contact MITM is undetectable. Signal's safety numbers solve this. BRNR's version uses emojis — language-agnostic, memorable, speakable aloud.

**Derivation algorithm (deterministic, client-side only):**
```typescript
// Encode both identity signing public keys, sorted lexicographically
// so both peers derive the same fingerprint
function deriveSafetyCode(
  myIdentitySignPkB64: string,
  peerIdentitySignPkB64: string,
): string {
  const sorted = [myIdentitySignPkB64, peerIdentitySignPkB64].sort();
  const combined = sorted[0] + ':' + sorted[1];
  // Hash with SHA-256 via WebCrypto
  const bytes = new TextEncoder().encode(combined);
  // ... digest, take first 6 bytes, map each to EMOJI_SET[byte % EMOJI_SET.length]
}

const SAFETY_EMOJI_SET = [
  '🔥','❄️','🌊','⚡','🌙','⭐','🔮','🎯',
  '🛡️','🗝️','🔐','💎','🏔️','🌿','🦋','🐉',
  '🎭','🎪','🎨','🎵','🌺','🍄','🦊','🐺',
  '🌌','🚀','⚓','🎲','🔔','💡','🌍','🏴‍☠️',
];
// 32 emoji → 5 bits per byte → 6 bytes → 6 emoji
```

**Scope: brnr-web** — new file `brnr-web/src/crypto/safetyCode.ts`

- `[ ]` Create `safetyCode.ts` with:
  - `SAFETY_EMOJI_SET` constant (32 emoji)
  - `async function deriveSafetyCode(myPkB64: string, peerPkB64: string): Promise<string[]>` — returns array of 6 emoji strings
  - Uses `crypto.subtle.digest('SHA-256', ...)` for hashing

**Scope: brnr-web** — `brnr-web/src/components/chat/ChatHeader.tsx`

- `[ ]` Add safety code display to the chat header. After E2EE handshake completes (i.e., `peerBundle` is known in `useChatSession`), derive and display the 6 emojis.
- `[ ]` Display as a row of 6 emoji chips, subtly placed (not the dominant element). Tapping them opens a modal: "Verify with your peer — say these 6 emojis out loud. If they match, your connection is secure."
- `[ ]` The hook `useChatSession` must expose `peerIdentitySignPkB64` to the header component. Add this to the return type of `useChatSession`.

**Scope: brnr-web** — `brnr-web/src/pages/OnboardingPage.tsx`

- `[ ]` Screen 3 of new onboarding (P3 above) should show the user's OWN fingerprint (their sign pk alone), not a combined one, since they have no peer yet. Label it "Your identity key" with 4 emojis derived from their own key. This is enough to make the concept tangible.

**Verification:**
- Two browser windows open the same chat → each should display the same 6 emojis in the safety code display (since derivation is symmetric)
- The fingerprint in Screen 3 of onboarding should be stable across page refreshes within the same session (same sessionStorage keys = same identity)

---

### P5 · Burn Clock — Visual TTL Countdown

**Why:** Messages have TTLs but nothing in the UI communicates when a room expires. The burn clock transforms a technical constraint into a visceral product feature — it makes ephemerality feel real.

**Scope: brnr-web** — `brnr-web/src/components/chat/ChatHeader.tsx`

- `[ ]` Accept `expiresAt: string | null` prop (ISO-8601 timestamp when the room expires, or null for "session" TTL).
- `[ ]` Add a `useBurnClock(expiresAt)` custom hook that:
  - Returns `{ label: string; urgency: 'normal' | 'warning' | 'critical' }` 
  - Updates every 60 seconds (or every 1 second when under 5 minutes)
  - `urgency` transitions: `normal` (>1h left), `warning` (15m–1h), `critical` (<15m)
  - Label format: `"23h 41m"` / `"47m"` / `"3m 12s"`
  - When TTL is `"session"`, show `"Session"` (no clock)

- `[ ]` Display next to the chat ID in the header:
  - `normal`: small flame icon + label, `color: var(--text-muted)`
  - `warning`: pulsing flame icon, `color: #D97706` (amber)
  - `critical`: red pulsing flame, `color: var(--danger)`

- `[ ]` The `expiresAt` value must come from the `server_hello` response. Verify `useChatSession` exposes it, or parse it from the `server_hello` payload and add to hook return type.

**Verification:**
- Create a room with "1 hour" TTL → header shows `🔥 59m` countdown that decrements
- Create a room with "session" TTL → header shows `🔥 Session` (no timer)

---

### P6 · Error State Polish

**Why:** Right now, errors (chat full, auth failed, rate limited, room burned) either fail silently or show broken states. Users have no recovery path. This adds proper toast notifications for transient errors and full-screen terminal states for fatal ones.

**Scope: brnr-web** — existing `brnr-web/src/components/ui/Toast.tsx`

- `[ ]` Verify `Toast.tsx` component can be triggered programmatically. If not, add a `useToast()` hook with `showToast(message, type)`.

**Scope: brnr-web** — new `brnr-web/src/pages/BurnedRoomPage.tsx` (or add as a state inside `ChatPage.tsx`)

- `[ ]` When `chat:wiped` event is received in `useChatSession`, instead of navigating away silently, transition to a full-screen "Room burned" state:
  - Show: 🔥 large flame animation
  - Headline: *"This conversation is gone."*
  - Subhead: *"All messages have been permanently deleted."*
  - CTA: "Start a new chat →" (navigates to `/`)

- `[ ]` Map known `chat:error` codes to user-facing messages (add to `useChatSession` error handling):

  | Code | Toast message |
  |---|---|
  | `CHAT_FULL` | "This room is full — max 2 participants" |
  | `RATE_LIMITED` | "Slow down — you're sending too fast" |
  | `UNAUTHENTICATED` | "Session expired — refreshing…" (then retry auth) |
  | `DEVICE_NOT_REGISTERED` | "Device not recognized — please reload" |
  | `NONCE_REUSED` | "Action already performed" |

- `[ ]` Add "Report" option in `SettingsDrawer.tsx`:
  - A "Report a concern" row at the bottom of the settings drawer
  - On tap, show a modal with category selector (SPAM / THREATENING / INAPPROPRIATE / OTHER)
  - On confirm, emit `chat:report_concern` event (wired in S6)
  - Show success toast: "Report received"

**Verification:**
- Panic wipe in one window → other window shows "Room burned" full-screen state
- Join a full room → toast shows "This room is full — max 2 participants"

---

## Sprint 3 — Delight & Distribution

**Goal:** The features that create retention, sharing, and the emotional experience of the product.  
**Estimated effort:** 3–5 focused days.

---

### D1 · QR Code Join

**Why:** For in-person "let's chat securely" moments, QR code scanning is zero-friction. Generates client-side, no server involvement.

**Scope: brnr-web**

- `[ ]` Install `qrcode` package:
  ```bash
  npm -w brnr-web install qrcode
  npm -w brnr-web install --save-dev @types/qrcode
  ```

- `[ ]` In `StartPage.tsx`, after a new room is created (or when displaying a created chat code), add a "Show QR" button that:
  - Generates a QR code for `https://brnr.ashwinsathian.com/c/${chatId}` using `qrcode.toDataURL()`
  - Displays it in a Modal (use existing `Modal.tsx` component)
  - Below the QR: "Scan to join" + the chat code in text

**Verification:**
- Create room → tap "Show QR" → modal shows scannable QR code
- Scan QR with phone camera → opens `brnr.ashwinsathian.com/c/{chatId}` → lands on chat

---

### D2 · Emoji Reactions Through E2EE

**Why:** Reactions add expressiveness with almost zero cognitive or technical cost. Going through E2EE means the server cannot observe what reaction was sent to which message.

**Scope: brnr-contracts** — `brnr-contracts/src/ws/chat.types.ts`

- `[ ]` Add `bodyType: 'reaction'` to the `MessageBodyType` union (alongside existing `'plaintext'` / `'e2ee_v2'`).  
  Actually, reactions are E2EE messages with `bodyType: 'e2ee_v2'` — the plaintext they encrypt is a structured payload. No protocol change needed at the contract layer for the body type. Instead:
  - The encrypted plaintext for a reaction is: `JSON.stringify({ _brnrReaction: { emoji: '🔥', targetMessageId: 'abc123' } })`
  - Client detects this sentinel after decryption

- `[ ]` Add a `BRNR_REACTION_SENTINEL = '_brnrReaction'` constant to contracts
- `[ ]` Add a `BrnrReactionPayload` type:
  ```typescript
  export type BrnrReactionPayload = {
    _brnrReaction: {
      emoji: '🔥' | '❤️' | '😂' | '💀' | '👁️';
      targetMessageId: string;
    };
  };
  ```
- `[ ]` Add `parseBrnrReactionBody(plaintext: string): BrnrReactionPayload | null` helper function

**Scope: brnr-web** — `useChatSession.ts`

- `[ ]` After decrypting an incoming message, check `parseBrnrReactionBody(decrypted)`. If it's a reaction, update local state to attach the reaction to the target message (don't add it to the main message list — maintain a separate `reactions: Map<messageId, emoji[]>` state).

- `[ ]` Export `sendReaction(emoji, targetMessageId)` from `useChatSession` — encrypts and emits the reaction as a normal E2EE message.

**Scope: brnr-web** — `brnr-web/src/components/chat/MessageBubble.tsx`

- `[ ]` Add reaction display: a small horizontal row of emoji badges below the bubble when `reactions[messageId]` is non-empty.
- `[ ]` Long-press (or right-click / hover on desktop) on any message bubble shows a reaction picker: `🔥 ❤️ 😂 💀 👁️` — tapping one calls `sendReaction(emoji, messageId)`.

**Verification:**
- Send a reaction → both sides see the emoji appear below the target message
- Reaction is E2EE: check network tab — only ciphertext is sent, no readable emoji

---

### D3 · Quick Phrases

**Why:** On mobile, typing is slow. One-tap preset phrases reduce friction for the most common things people say to open a conversation.

**Scope: brnr-web** — `brnr-web/src/components/chat/Composer.tsx`

- `[ ]` Add 6 one-tap chip buttons above the composer, visible when there's no text in the input:
  ```
  [ 👋 Hey ] [ ok ] [ lol ] [ brb ] [ gotta go ] [ 🔥 ]
  ```
- `[ ]` On tap, each calls `onSend(phrase)` immediately — no need to show it in the textarea first.
- `[ ]` Chips should hide once any text is typed (show only when `text === ''`).
- `[ ]` Chips scroll horizontally if needed (mobile viewport).

**Verification:**
- Open chat → chips visible above composer
- Tap "👋 Hey" → message sent immediately
- Start typing → chips disappear

---

### D4 · Presence Heartbeat

**Why:** Binary "online/offline" leaks metadata. A soft visual pulse driven by the peer's natural WebSocket activity (any event timestamp) gives the sense of presence without new server events.

**Scope: brnr-web** — `brnr-web/src/hooks/useChatSession.ts`

- `[ ]` Track `lastPeerActivity: number` (timestamp of last event from the peer — message, typing event, or seen event).
- `[ ]` Export `peerActiveRecently: boolean` — true if `Date.now() - lastPeerActivity < 30_000`.

**Scope: brnr-web** — `brnr-web/src/components/chat/ChatHeader.tsx`

- `[ ]` When `peerActiveRecently === true`, show a subtle animated dot (CSS keyframe pulse, using `var(--fg)` color) next to the peer's initial/avatar in the header.
- `[ ]` When `peerActiveRecently === false`, no dot (not "offline" text — just nothing).

**Verification:**
- Open chat with peer connected → pulsing dot visible in header
- No activity from peer for 31+ seconds → dot disappears

---

### D5 · "Next 🔥" — Return to Matchmaking from Chat

**Why:** BRNR's random match flow should feel like a continuous, fun experience — not a one-shot dead end. "Next" puts the user back in the queue immediately from inside a chat.

**Scope: brnr-web** — `brnr-web/src/components/settings/SettingsDrawer.tsx`

- `[ ]` Add a "Next 🔥" button at the bottom of the settings drawer (only visible when: (a) `prefs.randomChatAvailable` is true AND (b) the current chat was initiated via random match — expose this as a prop to the drawer).
- `[ ]` On tap:
  1. Show confirmation: *"Leave this conversation and find a new stranger?"* with [Next 🔥] [Cancel]
  2. On confirm: emit `chat:panic_wipe` on current chat, then navigate to `/match`

**Scope: brnr-web** — `brnr-web/src/pages/ChatPage.tsx`

- `[ ]` Pass `isRandomMatch: boolean` prop to `SettingsDrawer` (from router location state — matchmaking navigation already passes `role` via state).

**Verification:**
- Enter chat via random match → settings drawer shows "Next 🔥"
- Enter chat via "Start new chat" → "Next 🔥" does not appear

---

### D6 · Matchmaking Page Redesign

**Why:** The matchmaking page is a loading screen. Make it feel like the product's most exciting moment.

**Scope: brnr-web** — `brnr-web/src/pages/MatchmakingPage.tsx`

- `[ ]` Add "X people searching" counter:
  - Fetch from new endpoint or derive from matchmaking service
  - **Option A (no new endpoint):** Show a static `"Searching…"` with an animated flame — no counter (safest for privacy). This is the recommended path.
  - **Option B (new endpoint):** Add `GET /v1/matchmaking/queue-depth` that returns `{ approxDepth: number }` (rounded down to nearest 5, min 0). Display `"~${approxDepth} people searching"` when > 0.
  - **Decision:** Start with Option A. Add Option B only if the matchmaking queue gets real traffic.

- `[ ]` Redesign the animation:
  - Large animated flame (CSS or Lottie-style SVG) as the hero element
  - Subtle pulsing glow effect on the BRNR logo
  - Tagline below: *"Finding someone to talk to…"*

- `[ ]` Ensure "Stop searching" button is large and accessible (at least 44×44pt, high contrast).

- `[ ]` On match found: flash a brief "Someone found you 🔥" confirmation state (500ms) before navigating to the chat.

**Verification:**
- Navigate to `/match` → animated flame, prominent stop button
- Receive match → brief flash of "Someone found you 🔥" before chat loads

---

### D7 · PWA Manifest + Service Worker

**Why:** Mobile users on Android get an "Add to Home Screen" prompt automatically if a valid PWA manifest is present. This is free mobile distribution without the App Store.

**Scope: brnr-web/public/** — new file `brnr-web/public/manifest.json`

- `[ ]` Create `manifest.json`:
  ```json
  {
    "name": "BRNR",
    "short_name": "BRNR",
    "description": "Burner chats. No accounts. No history. End-to-end encrypted.",
    "start_url": "/",
    "display": "standalone",
    "background_color": "#0D0B0A",
    "theme_color": "#0D0B0A",
    "orientation": "portrait",
    "icons": [
      {
        "src": "/favicon.svg",
        "sizes": "any",
        "type": "image/svg+xml",
        "purpose": "any maskable"
      }
    ]
  }
  ```
  Note: For proper PWA on iOS/Android, PNG icons at 192×192 and 512×512 are needed. For now, use the SVG. Add PNG icons when available.

- `[ ]` Add `<link rel="manifest" href="/manifest.json" />` to `brnr-web/index.html` in the `<head>`.

**Service Worker — minimal app-shell caching:**

- `[ ]` Create `brnr-web/public/sw.js`:
  ```javascript
  // App-shell service worker — cache static assets, network-first for API
  const CACHE = 'brnr-v1';
  const APP_SHELL = ['/', '/index.html'];

  self.addEventListener('install', (e) => {
    e.waitUntil(caches.open(CACHE).then(c => c.addAll(APP_SHELL)));
    self.skipWaiting();
  });

  self.addEventListener('activate', (e) => {
    e.waitUntil(
      caches.keys().then(keys =>
        Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))
      )
    );
  });

  self.addEventListener('fetch', (e) => {
    const url = new URL(e.request.url);
    // Network-first for API calls
    if (url.pathname.startsWith('/v1') || url.pathname.startsWith('/socket.io')) return;
    // Cache-first for static assets
    e.respondWith(
      caches.match(e.request).then(cached => cached ?? fetch(e.request))
    );
  });
  ```

- `[ ]` Register service worker in `brnr-web/src/main.tsx`:
  ```typescript
  if ('serviceWorker' in navigator && import.meta.env.PROD) {
    navigator.serviceWorker.register('/sw.js');
  }
  ```

**Verification:**
```bash
# Build and preview
npm -w brnr-web run build && npm -w brnr-web run preview
# Open https://brnr.ashwinsathian.com in Chrome
# DevTools → Application → Manifest → should show BRNR manifest
# DevTools → Application → Service Workers → should show sw.js registered
# On Android Chrome: browser shows "Add to Home Screen" banner
```

---

### D8 · Mobile Browser UX Fixes

**Why:** Mobile browsers have keyboard-cover issues, safe-area inset issues, and input zoom issues. These must be verified and fixed.

**Scope: brnr-web** — various files

- `[ ]` Verify the composer input doesn't get covered by the mobile soft keyboard. The fix uses `window.visualViewport` API:
  - In `ChatPage.tsx`, add a `useEffect` that listens to `window.visualViewport.addEventListener('resize', ...)` and adjusts the scroll position of the message list.
  - Alternatively, ensure `position: sticky` + `bottom: env(safe-area-inset-bottom)` is applied to the composer container.

- `[ ]` Verify no horizontal overflow on any screen (`overflow-x: hidden` on root):
  ```bash
  # Add to index.css if not present:
  # html, body { overflow-x: hidden; }
  ```

- `[ ]` Verify all interactive elements are ≥44×44px. Run through each button in:
  - `ChatHeader.tsx` (back, settings, panic wipe buttons)
  - `Composer.tsx` (burn toggle, send button)
  - `StartPage.tsx` (all buttons)
  - `MatchmakingPage.tsx` (stop searching button)

- `[ ]` Prevent double-tap zoom on buttons:
  ```css
  button { touch-action: manipulation; }
  ```
  Add to `index.css`.

- `[ ]` Verify `font-size: 16px` minimum on all inputs (iOS Safari zooms in on inputs with < 16px font). Check `Composer.tsx` textarea and `StartPage.tsx` code input.

**Verification:**
- Open app on iOS Safari (or Chrome iOS) and Android Chrome
- Type a message → keyboard appears → composer stays visible above keyboard
- No horizontal scroll on any screen
- All buttons feel tappable with a thumb

---

## Sprint 4 — Privacy & Trust Communication

**Goal:** Build user trust through transparency. Zero PII means zero to hide.  
**Estimated effort:** 1–2 focused days.

---

### T1 · Privacy Page

**Why:** Even a zero-PII product needs a privacy page. It builds trust, satisfies GDPR Article 13 disclosure requirements, and signals seriousness.

**Scope: brnr-web** — new file `brnr-web/src/pages/PrivacyPage.tsx`

- `[ ]` Create a clean, minimal privacy page at route `/privacy`.
- `[ ]` Add route in `App.tsx`: `<Route path="/privacy" element={<PrivacyPage />} />`
- `[ ]` Content structure:

  **What we collect: Nothing about you.**
  - No email, phone number, or name — ever.
  - A random anonymous token is generated fresh in your browser each session.
  - It is discarded when you close the tab.

  **What we store: Temporary ciphertext.**
  - Your encrypted messages (we cannot read them — you hold the only keys).
  - Auto-deleted after 24 hours maximum, sooner when you leave.

  **What we share: Nothing. There's nothing to share.**

  **Where data lives:**
  - A private server in [Your City, Country]. Not in any cloud provider.
  - We have no third-party analytics, no ad networks, no tracking pixels.

  **Legal contact:**
  - For legal inquiries only: [your email] — not for support.

  **[Warrant Canary]** ← see T2 below

  **[Open source]** ← link to GitHub repo ← see T3

- `[ ]` Link to `/privacy` from `SettingsDrawer.tsx` and from the Onboarding "Your identity" screen footer.

**Verification:**
- `/privacy` route loads, text is readable and correct
- Link from settings drawer opens it

---

### T2 · Warrant Canary

**Why:** A warrant canary is a dated statement that no government data request has been received. It requires monthly updating but builds significant trust with the exact users BRNR targets.

**Scope: brnr-web** — `brnr-web/src/pages/PrivacyPage.tsx`

- `[ ]` Add at the bottom of the privacy page:

  > **Warrant Canary** — As of June 2026, BRNR has never received a legal demand for user data. We cannot receive meaningful demands because we hold none. This statement is updated monthly.

- `[ ]` Add a note in this document (BRNR_OVERHAUL_PLAN.md — or a MAINTENANCE.md after this file is removed) reminding to update the warrant canary monthly.

**Verification:**
- Warrant canary text appears on `/privacy` with the correct current month/year

---

### T3 · Open Source Badge + Audit Invite

**Why:** "Open source" is the only provable trust signal in security software. It makes the encryption claims verifiable.

**Scope: brnr-web** — `brnr-web/src/pages/OnboardingPage.tsx` and `brnr-web/src/pages/PrivacyPage.tsx`

- `[ ]` Add to the bottom of Onboarding Screen 1:
  > *Open source — anyone can verify our claims* [→ GitHub]

- `[ ]` Add to `PrivacyPage.tsx`:
  > **Open source.** BRNR's full source code is publicly available. You can verify every claim on this page. [View on GitHub →]

- `[ ]` **Note:** If the GitHub repo is not yet public, replace with: *"Source code available on request — security researchers welcome."* Make the repo public when ready.

**Verification:**
- Onboarding screen 1 shows open source note
- Privacy page has GitHub link

---

### T4 · "What Happens When The Room Burns" In-App Explainer

**Why:** Users don't understand ephemerality technically. An in-app explainer tied to the burn clock creates an emotional moment of understanding.

**Scope: brnr-web** — `brnr-web/src/components/chat/ChatHeader.tsx`

- `[ ]` Add a `❓` or `ⓘ` button next to the burn clock display (P5).
- `[ ]` Tapping it shows a modal (`Modal.tsx`) with:
  > **What happens when this chat burns?**
  >
  > **Messages:** Deleted from our server. Automatically. No manual trigger needed.
  >
  > **Your encryption keys:** They live only in this browser session — not stored on our server, not stored in your device's storage. When you close this tab, they're gone.
  >
  > **After the burn:** Even you cannot recover this conversation. Neither can we. Neither can anyone.
  >
  > *[Link to full privacy policy →]*

**Verification:**
- Chat header shows `❓` next to burn clock
- Tapping it opens the explainer modal
- Modal links to `/privacy`

---

## Final Verification

**Run this checklist when all sprint items above are checked ✅**

### Build Verification
```bash
# All packages must build clean with no TypeScript errors
npm -w brnr-contracts run build
npm -w brnr-api run build
npm -w brnr-web run build

# No media references should remain anywhere
grep -r "MediaModule\|media\.module\|media-store\|BRNR_MEDIA\|BrnrMedia\|parseBrnrMediaBody\|_brnrMedia\|mediaUtils" \
  brnr-api/src/ brnr-contracts/src/ brnr-web/src/ \
  --include="*.ts" --include="*.tsx"
# Expected output: (empty — zero results)
```

### Functional Verification (manual)

Run the dev server:
```bash
npm -w brnr-api run start:dev &
npm -w brnr-web run dev &
```

Walk through each flow:

- `[ ]` **Onboarding:** First visit shows 3 screens. Screen 3 displays emoji fingerprint. Completing onboarding lands on StartPage.
- `[ ]` **Start page:** Random match is the hero button (first, full-width). "Start new chat" and "Join with code" are secondary.
- `[ ]` **Share link:** Create a room → copy link → open link in incognito → auto-joins the same chat room.
- `[ ]` **QR code:** Create a room → show QR → scan with phone → joins chat.
- `[ ]` **E2EE handshake:** Two browser windows join the same chat → safety code (6 emojis) appears in both headers → both windows show the SAME 6 emojis.
- `[ ]` **Burn clock:** Create room with 1h TTL → header shows countdown. Create with session TTL → header shows "Session".
- `[ ]` **Reactions:** Long-press a message bubble → reaction picker appears → send reaction → appears on both sides.
- `[ ]` **Quick phrases:** Open chat → chips visible above composer → type something → chips disappear.
- `[ ]` **Panic wipe:** Trigger from settings → other window shows "Room burned" full-screen state.
- `[ ]` **"Next 🔥":** Enter chat via random match → settings drawer shows "Next 🔥" → confirm → wipes and navigates to `/match`.
- `[ ]` **Privacy page:** Navigate to `/privacy` → full content visible → warrant canary present.
- `[ ]` **No media:** `POST /v1/media` returns 404 (endpoint removed).
- `[ ]` **Redis AOF:** `redis-cli CONFIG GET appendonly` returns `yes`.
- `[ ]` **PWA:** Open in Chrome → DevTools → Application → Manifest loads. Service worker registered.
- `[ ]` **Mobile:** Open in iOS Safari and Chrome Android → no keyboard cover → no horizontal scroll → all buttons tappable.

### Production Build Verification
```bash
npm -w brnr-web run build
npm -w brnr-web run preview
# Open http://localhost:4174 — verify all flows above still work in production build
```

---

## Cleanup & Removal

**When all items above are verified complete:**

1. Delete this file:
   ```bash
   git rm BRNR_OVERHAUL_PLAN.md
   ```

2. Create a MAINTENANCE.md (not this document — a lightweight permanent one) with:
   - Monthly warrant canary update reminder (update the date in `PrivacyPage.tsx`)
   - Quarterly: rotate signed prekeys (update `webE2ee.ts` / mobile equivalent)
   - Protocol v2 roadmap note (message padding to bucket boundary)

3. Commit the deletion:
   ```bash
   git add -A
   git commit -m "feat(brnr): complete overhaul — all sprints verified"
   ```

---

## Quick Reference: Files Touched by This Plan

| File | Sprint | Change Type |
|---|---|---|
| `brnr-api/src/media/` (entire dir, 5 files) | S1 | DELETE |
| `brnr-api/src/app.module.ts` | S1 | Remove MediaModule import |
| `brnr-api/src/main.ts` | S1 | Revert 6MB → 1MB body limit |
| `brnr-contracts/src/rest/media.dto.ts` | S1 | DELETE |
| `brnr-contracts/src/index.ts` | S1 | Remove media.dto export |
| `brnr-web/src/mediaUtils.ts` | S1 | DELETE |
| `brnr-api/src/share-link/share-link.controller.ts` | S2 | Add OG tags, web fallback |
| `brnr-api/src/chat/chat.gateway.ts` | S3, S4, S6 | Rate limit prekeys, panic nonce, report event |
| `brnr-contracts/src/ws/chat.events.ts` | S4, S6 | Add ReportConcern event |
| `brnr-contracts/src/ws/chat.types.ts` | S4, D2 | PanicWipePayload nonce, BrnrReactionPayload |
| Redis config | S5 | Enable AOF |
| `brnr-web/src/pages/StartPage.tsx` | P1, P2 | Share link UI, random match hero |
| `brnr-web/src/pages/OnboardingPage.tsx` | P3, T3 | 3-screen redesign, open source badge |
| `brnr-web/src/crypto/safetyCode.ts` | P4 | NEW — emoji fingerprint derivation |
| `brnr-web/src/components/chat/ChatHeader.tsx` | P4, P5, D4, T4 | Safety code, burn clock, heartbeat, explainer |
| `brnr-web/src/hooks/useChatSession.ts` | P4, P5, D4 | Expose peerPk, expiresAt, peerActiveRecently |
| `brnr-web/src/components/chat/MessageBubble.tsx` | D2 | Reaction display + picker |
| `brnr-web/src/components/chat/Composer.tsx` | D3 | Quick phrase chips |
| `brnr-web/src/components/settings/SettingsDrawer.tsx` | P6, D5 | Report concern, Next 🔥 button |
| `brnr-web/src/pages/ChatPage.tsx` | P6, D5 | Panic wipe state, burned room screen |
| `brnr-web/src/pages/MatchmakingPage.tsx` | D6 | Animation redesign, match flash |
| `brnr-web/public/manifest.json` | D7 | NEW — PWA manifest |
| `brnr-web/public/sw.js` | D7 | NEW — Service worker |
| `brnr-web/index.html` | D7 | Add manifest link |
| `brnr-web/src/main.tsx` | D7 | Register service worker |
| `brnr-web/src/index.css` | D8 | touch-action, overflow-x |
| `brnr-web/src/pages/PrivacyPage.tsx` | T1, T2, T3 | NEW — Privacy page |
| `brnr-web/src/App.tsx` | T1 | Add /privacy route |
| `brnr-contracts/src/ws/chat.types.ts` | D2 | BrnrReactionPayload, parseBrnrReactionBody |

---

*This document is a living implementation tracker. Update checkboxes as work progresses. Delete the file when all items are complete and the Final Verification checklist passes.*

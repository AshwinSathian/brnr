# BRNR Engineering Architecture — Relaunch Build Plan
## Technical Design for Ephemeral Rooms, Report/Block, and Codebase Remediation

**Status:** v1 — for founder review
**Author:** External engineering/architecture review (retained engagement)
**Scope:** How to build what [`01-product-strategy.md`](./01-product-strategy.md) and [`02-trust-safety-compliance.md`](./02-trust-safety-compliance.md) specify. Does not revisit product rationale, T&S legal analysis, hosting/infra, or app-store enrollment timing — those are settled elsewhere.
**Companion docs:** the two documents above; [`docs/design-v2-plan.md`](../design-v2-plan.md) (house style, UI components referenced below); E2EE hardening RFC (project memory).

---

## 1. Executive Summary

**Recommendation: ship pairwise Double Ratchet fan-out for Ephemeral Rooms, as proposed, with three concrete refinements — and do not attempt an MLS or Sender Keys implementation on this horizon.** Fan-out costs nothing new on the audit surface (it is the existing, already-hardened `@brnr/crypto` X3DH + Double Ratchet primitive, invoked O(n²) times instead of once) and it is the only group-messaging approach a solo founder can realistically ship, test, and get independently reviewed within 6–12 months. Signal's own Sender Keys protocol is a genuine cryptographic primitive with its own message-key ratchet, distribution mechanism, and formally analyzed (and once revised) security properties — see [Sy et al., "WhatsUpp with Sender Keys?"](https://eprint.iacr.org/2023/1385.pdf) — and adopting it would mean auditing new code, not reusing audited code. MLS ([RFC 9420](https://en.wikipedia.org/wiki/Messaging_Layer_Security)) is the technically superior long-term answer — it is what Apple, Google, Wire, and Cisco Webex now ship for exactly this problem — but its TypeScript/WASM tooling is immature (only early-stage libraries like `ts-mls`, `mls-ts`, and fresh WASM bindings for the Rust `OpenMLS` implementation exist as of mid-2026) and TreeKEM's group-state machine is a multi-year undertaking to implement, test, and audit correctly, not a 6–12 month one. This composes cleanly with the existing stack: Rooms is a new, parallel session type sitting beside 1:1 chat, sharing the same TTL-only, zero-PII Redis data model and the same X3DH/Double Ratchet crypto, gated on the 1:1 protocol's pending external audit completing first — exactly as the product doc specifies, and this document validates that sequencing rather than second-guessing it.

The report/block design translates directly onto BRNR's existing Redis-TTL patterns without inventing new architecture: report is a new REST endpoint (not a WS tunnel) that ages out in 30 days, and block is a client-side hash list plus a server-side freeze flag with a TTL derived from the chat's own remaining lifetime. Both fit the codebase's existing conventions (`ChatsController`, `ChatRosterRepo`, `MessageStoreService`) rather than requiring a new subsystem.

The one piece of real codebase debt found — two parallel navigation stacks in `brnr-mobile` — has a clean, low-risk resolution: `app/_layout.tsx` (Expo Router) is already the live entry point per `package.json`'s `"main": "expo-router/entry"`; `App.tsx` and `index.ts` are dead code from a prior architecture that never got deleted. No other structural debt of comparable size was found.

---

## 2. Research Findings

### 2.1 Sender Keys vs. pairwise fan-out vs. MLS

**Sender Keys** (used by Signal, WhatsApp, and originally Facebook Messenger for groups) works by having each device generate one symmetric sender-key ratchet, distribute it to every other group member over already-established pairwise Signal Protocol channels, and then encrypt each group message once with that ratchet — turning group send from O(n²) pairwise encryptions into O(n) key distributions plus O(1) encryption per message. It gets forward secrecy from its own hash ratchet, but its post-compromise security on membership change is comparatively weak: a member removed from the group can still decrypt messages until the sender key is explicitly rotated and redistributed to everyone else, and a compromised sender key requires a full re-key across the group, not just the two parties involved ([Sender Keys — Wikipedia](https://en.wikipedia.org/wiki/Sender_Keys); [WhatsUpp with Sender Keys? Analysis, Improvements and Security Proofs](https://eprint.iacr.org/2023/1385.pdf), which found and fixed real gaps in the informally-specified original scheme). Critically, Sender Keys is its own cryptographic construction, distinct from the Double Ratchet BRNR has already built and is submitting for audit — building it means introducing new protocol code, new distribution messages, and a new audit line item.

**MLS / TreeKEM** ([RFC 9420](https://en.wikipedia.org/wiki/Messaging_Layer_Security)) generalizes the same problem with a binary "ratchet tree": each member is a leaf holding a KEM keypair, internal nodes hold derived KEM keypairs, and a group operation (add/remove/update) touches only O(log n) nodes on the path from the changed leaf to the root, giving every member an efficiently-updatable shared secret with strong forward secrecy and post-compromise security on every membership change — a property neither Sender Keys nor pairwise fan-out cleanly delivers. Alwen, Coretti, Dodis, and Tselekounis's "Security Analysis and Improvements for the IETF MLS Standard for Group Messaging" (CRYPTO 2020) — summarized in [Alwen's IETF 110 cryptographic-analysis-of-MLS presentation](https://datatracker.ietf.org/meeting/110/materials/slides-110-mls-cryptographic-analysis-of-mls-00) — introduced the Continuous Group Key Agreement (CGKA) framework and Post-Compromise Forward Security notion that underpins MLS's formal security proofs, finding TreeKEM delivers strong PCS but comparatively weak forward secrecy in its earlier drafts. Follow-on work (["On the Insider Security of MLS"](https://link.springer.com/chapter/10.1007/978-3-031-15979-4_2), ["Quarantined-TreeKEM"](https://dl.acm.org/doi/10.1145/3658644.3690265)) shows this is still an active, evolving academic area, not a settled-and-forgotten spec. Production adoption in 2025–2026 is real: Wire (a founding co-author of MLS) reached general availability in April 2025; Cisco Webex has used draft MLS since inception for Zero Trust meetings; Google Messages and Apple Messages began rolling out MLS-based E2EE for RCS in May 2026 ([IETF blog](https://www.ietf.org/blog/rcs-adopts-mls/); [9to5google](https://9to5google.com/2025/07/16/google-messages-rcs-mls/)). But every one of those is a well-resourced team building against the mature Rust reference implementation `OpenMLS` or a comparable native library, with dedicated cryptography engineers and multi-year runways ([openmls/openmls on GitHub](https://github.com/openmls/openmls)). The TypeScript/React Native/PWA ecosystem BRNR ships against has no equivalent maturity — `ts-mls` and `mls-ts` are early-stage, and `OpenMLS`'s WASM bindings are described in its own changelog as still receiving "steady progress on robustness and APIs" as of January 2026, i.e., not yet a boring, auditable dependency ([OpenMLS blog](https://blog.openmls.tech/)). Standing up MLS also requires a Delivery Service and Authentication Service architecture beyond just the crypto library — real new server-side surface, not a drop-in.

**Verdict:** pairwise fan-out is the right MVP choice specifically because it is not a new cryptographic decision — it is O(n²)/2 instances of a protocol BRNR is already paying to have independently reviewed. The tradeoff BRNR is accepting is real (weaker PCS on membership change than MLS delivers, O(n²) message fan-out cost, and materially more client-side state — up to 7 concurrent Double Ratchet sessions per participant at the 8-person cap) but it is a bounded, understood tradeoff, not an unknown one, and it is explicitly scoped to stay bounded by the ≤8 cap. This document validates the product doc's proposal rather than overriding it, with the refinements in Section 3.

### 2.2 Audit cost/scope precedent

Trail of Bits' two public SimpleX engagements are the best available precedent for a solo-team messaging audit, because SimpleX is itself a small, comparably-scoped team:

- **2022 — implementation security assessment.** Two engineers, one calendar week, scoped specifically to `simplexmq` (the library owning all cryptography and networking). Found 2 medium and 2 low-severity issues, all requiring high-difficulty exploitation; assessed maturity across eight categories, five rated strong/satisfactory ([SimpleX blog](https://simplex.chat/blog/20221108-simplex-chat-v4.2-security-audit-new-website.html); [GitHub mirror](https://github.com/simplex-chat/simplex-chat/blob/stable/blog/20221108-simplex-chat-v4.2-security-audit-new-website.md)).
- **2024 — cryptographic design review.** One week, scoped to the *design* of the SimpleX network's protocols rather than a line-by-line implementation review. Found 3 medium and 1 low-severity issues, again all high-difficulty ([SimpleX blog](https://simplex.chat/blog/20241014-simplex-network-v6-1-security-review-better-calls-user-experience.html)).

Neither engagement discloses pricing. Public benchmarks for comparable specialized-firm work put a boutique security/cryptography audit for a small startup in the **low-to-mid five figures USD for a 1–2 week, 1–2 engineer engagement**, with broader compliance-driven audits running $10k–$60k and full enterprise-grade mobile-app security reviews reaching $20k–$75k+ ([Mobile App Security Audit Cost 2026](https://suffescom.co.uk/blog/mobile-app-security-audit-cost); [IT Security Audit Cost Guide 2025](https://tracynar.com/it-security-audit-cost-guide/)). Treat this as a budgeting range to get direct quotes against (Trail of Bits, Cure53, NCC Group, and Radically Open Security are the usual boutique-firm shortlist for this scope), not a quote.

**Implication for BRNR's two audits:**
1. **1:1 `@brnr/crypto` audit (closes OQ6).** `@brnr/crypto` is a single, unversioned suite — one Double Ratchet implementation, X3DH bootstrap, no legacy variants, per the explicit comment in `brnr-contracts/src/ws/chat.types.ts`. This is directly comparable in scope to SimpleX's 2022 engagement: a 1-engineer-week-to-2-engineer-week **implementation** review of one crypto library. Budget for the low end of the five-figure range.
2. **Group-protocol audit (gates Phase 3 shipping "final").** Because pairwise fan-out introduces no new cryptographic primitive, this second engagement is a **design/composition review** — is the multicast logic correctly isolating each pairwise session, is invite-link redemption sound, does join/leave state handling leak anything — not a new-primitive implementation review. This is the SimpleX-2024 shape, not the SimpleX-2022 shape, and should be scoped and priced accordingly (narrower, likely cheaper) once Phase 3 has shipped behind a flag with real usage to review (Section 6).

---

## 3. Group Protocol Design — Ephemeral Rooms

### 3.1 Session and key lifecycle

A Room is created by one participant (the creator), who receives a `roomId` (12-character code, same alphabet as `CHAT_ID_REGEX`, but minted from a distinct namespace so room and 1:1 codes are never ambiguous — recommend `ROOM_ID_REGEX` with a fixed non-conflicting prefix, e.g. always beginning with a letter reserved from 1:1 code generation). At creation the creator also sets a duration (`RoomTtlOption`, extending the existing `ChatTtlOption` pattern with "event"-style options per the product doc's Section 4).

Each subsequent participant joins via an invite link, not the raw `roomId` — this is a deliberate divergence from 1:1 chat, and necessary: a bare 12-char code brute-forced against a 2-participant chat is already a known-accepted risk at BRNR's current scale, but an 8-participant room is a meaningfully larger target (more code exists, more sessions to guess into) and invite links are now the stated growth surface. An invite link is `roomId` plus a separate 128-bit random `inviteToken` that is never derivable from `roomId` alone: `https://brnr.app/r/{roomId}?k={inviteToken}`. The server stores only `sha256(inviteToken)`, matching the pattern BRNR already uses for delete-capability tokens (`DELETE_TOKEN_HASH_FIELD` / `DELETE_TOKEN_HASH_ALGO` in `brnr-contracts/src/ws/chat.types.ts`) — redemption never round-trips the plaintext token through logs.

On redemption, the new participant performs an X3DH handshake with **every existing room member**, using the identical `@brnr/crypto` prekey-bundle/one-time-prekey flow 1:1 chat already uses (`PrekeyBundlePublish`/`PrekeyBundleRequest`/`OneTimePrekeysPublish` in `brnr-contracts/src/ws/chat.types.ts`, backed by `PrekeyBundleRepo` and `OneTimePrekeyRepo`). No new key-agreement code is needed — only that this now happens N−1 times per join instead of once. At full capacity (8 participants) this is 28 pairwise Double Ratchet sessions total across the room, and each client holds up to 7 concurrent ratchet states.

**Membership change semantics (the honest tradeoff):**
- **Join:** only the joiner's N−1 new pairwise sessions are created; every existing pair's ratchet state is untouched. This is actually a *better* property than Sender Keys, which requires distributing a fresh sender key to the whole group on every join to avoid the new member trivially decrypting pre-join history it was never sent (fan-out has no equivalent problem — the new member simply has no session with anyone, so there is nothing to leak).
- **Leave / removal:** this is where fan-out is honest about *not* delivering MLS-grade post-compromise security. There is no cryptographic revocation — a removed participant's existing pairwise ratchets with the others are still cryptographically valid. "Removal" is enforced as a **roster and delivery** control, not a **key** control: the server stops delivering that participant's roster entry and rejects future `SendMessage` frames it or to it, and each remaining client locally deletes its ratchet state for the removed participant and will re-run X3DH from scratch if that participant is later re-invited. This must be stated plainly in-product (mirrors the T&S doc's own "block degrades honestly" framing) — it is a deliberate, disclosed limitation, not a bug.

### 3.2 Server-side enforcement (Redis schema)

Extend, don't replace, the existing per-chat Redis conventions (`REDIS_KEYS`, `REDIS_KEY_PREFIX`, roster-index-plus-per-entry pattern from `ChatRosterRepo`). Recommend a new, parallel key family rather than overloading `chat:*`, so the audited 1:1 code paths in `chat.gateway.ts` are never touched by Rooms logic:

| Key | Shape | TTL |
|---|---|---|
| `room:{roomId}:meta` | JSON `{creatorParticipantId, ttlOption, createdAt, maxParticipants: 8}` | room duration |
| `room:{roomId}:invite` | `sha256(inviteToken)` | room duration (invite expires with the room) |
| `room:{roomId}:roster:__index` | JSON array of participantIds | room duration, refreshed on join (mirrors `rosterIndexKey`) |
| `room:{roomId}:roster:{participantId}` | JSON roster entry (same shape as `ChatRosterEntry`) | room duration |
| `room:{roomId}:msgs:{participantId}` | per-recipient pending-envelope queue (only if offline-delivery buffering is wanted; optional for v1 if Rooms requires all members online, matching Telegram Secret Chats' own online-both-parties constraint, which is an acceptable v1 simplification) | room duration |

The **≤8 cap** is enforced exactly like today's `CHAT_FULL` check (`distinctUserIds.size >= 2` in `chat.gateway.ts`), generalized to a configurable `maxParticipants` read from `room:{roomId}:meta`, returning a new `ROOM_FULL` error code (added to `ChatErrorCode` in `brnr-contracts`) rather than reusing `CHAT_FULL`, so 1:1 and Room error handling stay legible on the client. **Duration-based self-destruct** reuses `MessageStoreService`'s existing TTL-write pattern (`getChatTtlSec` / `isChatSessionTtl` / `sessionExpire`) verbatim, generalized to read from `room:{roomId}:meta` instead of the chat TTL key — no new expiry mechanism, just a second caller of the same logic.

**New gateway vs. extending `ChatGateway`:** recommend a **separate `RoomGateway`** (own namespace, e.g. `/room`) that imports and reuses `RedisService`, `DeviceRepo`, `PrekeyBundleRepo`, `OneTimePrekeyRepo`, and a new `RoomRosterRepo`/`RoomStoreService` pair structurally identical to `ChatRosterRepo`/`MessageStoreService` but parametrized for N participants, rather than adding `kind: '1:1' | 'room'` branching into the already-audited, 1,366-line `ChatGateway`. This costs some duplication but means the Rooms feature literally cannot regress the reviewed 1:1 code path — worth the tradeoff given the audit is the whole point of reusing the primitive.

### 3.3 Client-side multicast

On send, the client iterates its N−1 local ratchet sessions, encrypts once per recipient (payload is unchanged `E2eeDoubleRatchetMessage` shape, just N−1 of them), and submits a single `SendMessage` frame containing an array of `{recipientParticipantId, envelope}` pairs. `RoomGateway` does **not** broadcast to the room (unlike `ChatGateway`'s `server.to(room).emit(...)` pattern) — it validates sender membership and per-envelope size, then unicasts each envelope only to its named recipient's socket(s). This is the one meaningful new piece of server logic Rooms needs, and it is routing, not cryptography — an easier thing to get right and to review. Bandwidth cost is trivial at BRNR's message-size cap (`MAX_MESSAGE_BODY_LEN = 2048`): worst case 7 envelopes ≈ 14KB per message at full room capacity.

---

## 4. Report & Block Implementation Design

### 4.1 Report — new REST endpoint, `ReportConcern` untouched

Per the T&S doc, `ChatEvents.ReportConcern` stays exactly as it is (category-enum-only, 7-day Redis list, existing rate limit, existing tests in `chat.gateway.spec.ts` untouched) — it becomes a lightweight secondary signal, not the reporting feature. The real feature is a new REST endpoint, following the existing `ChatsController` pattern (`JwtAuthGuard`, `@Throttle`, DTO validation via `@brnr/contracts`):

```
POST /chats/:chatId/reports
```

New contracts (`brnr-contracts/src/rest/reports.dto.ts`, exported from `index.ts` alongside the existing `chats.dto.ts`):

```typescript
export const BRNR_REPORTS_ROUTES = {
  root: "chats",
  reportPattern: ":chatId/reports",
} as const;

export type ReportCategory = "SPAM" | "THREATENING" | "INAPPROPRIATE" | "OTHER";

export type ReportedMessageDto = Readonly<{
  senderParticipantId: string;
  plaintext: string;   // already decrypted, client-side only — never re-encrypted for transport
  sentAt: string;       // ISODate
}>;

export class ReportBundleRequestDto {
  category!: ReportCategory;
  messages!: ReportedMessageDto[]; // bounded: max 20 entries, server rejects more
  note?: string;
  devicePlatform!: "ios" | "android" | "web";
}

export class ReportBundleResponseDto {
  ok!: true;
  reportId!: string;
}
```

Server-side: validate `messages.length <= 20`, reject anything older than 10 minutes relative to `sentAt` of the newest entry (mirrors the T&S doc's "20 messages or 10 minutes, whichever is smaller" spec), then store as `report:{reportId}` — JSON, application-level AES-GCM encrypted at rest using a server-held key before the `setJsonEx` write (this is new: BRNR's existing Redis writes are plaintext-in-Redis by design because message bodies are already E2EE ciphertext at rest; report bundles are the first case of *plaintext* BRNR voluntarily stores, so they need their own at-rest encryption layer, not a Redis-level guarantee). TTL 30 days (`2_592_000` sec, per `REDIS_KEYS`-style constant addition). Maintain `reports:index` as a Redis sorted set (`zAdd`, already exposed on `RedisService`) scored by `reportedAt`, refreshed alongside, so a founder-review script can page through recent reports without a `KEYS` scan.

Rate limit: the T&S doc recommends re-tuning to 3/day per device once bundles carry real payload weight. Because this is a REST endpoint, `@nestjs/throttler`'s in-memory per-process limiter is the default option and is consistent with the existing `wsRate` Map's own documented "in-memory + per-process only (good enough for v1 / single instance)" tradeoff in `chat.gateway.ts` — reuse that same accepted limitation rather than introducing a Redis-backed limiter just for this one endpoint (flagged as a future unification opportunity in Section 8, not a blocker).

**Client integration:** mobile and web both get a new "Report" flow reachable from the chat header/message long-press menu (design-v2-plan.md already has the `GlassCard`/`BottomSheet` primitives to build a preview sheet on). The flow: assemble the bundle locally from already-decrypted message state already held in the client (no new decryption, no server round-trip to "fetch" history) → render a preview sheet showing exactly what will be sent → on confirm, `POST` the bundle → show confirmation toast. This is pure client-side assembly against state the chat screens already hold in memory (`ChatMessageList`'s existing message array), not a new sync mechanism.

### 4.2 Block — local hash-list plus server-side rendezvous freeze

**Local block-list** is pure client state, no contracts changes needed: `sha256(chatId)` stored in existing persisted-preferences infrastructure (`brnr-mobile/src/state/preferences.ts`, web's equivalent `usePreferences.ts`/`preferences.ts`), checked at the chat-code-entry point (`StartChatForm`/`StartPage`) before a join is even attempted.

**Server-side freeze** is a new REST endpoint mirroring the report endpoint's shape:

```
POST /chats/:chatId/block
```

This requires introducing a canonical chat-record concept BRNR doesn't quite have today — currently TTL is tracked per-message and per-roster-entry independently (`MessageStoreService.getChatTtlSec` reads a `kTtl` key written at first `ClientHello`), with no single "the chat record" key to freeze. Recommend adding `chat:{chatId}:frozen` (existence-flag, no payload needed) with a TTL set to the *remaining* TTL of the chat, computed via `RedisService.ttl()` against the existing `kTtl` key at block time (not a fixed new TTL — it must expire exactly when the chat's own TTL would have, so an unblock is never needed, matching the T&S doc's "nothing needs unblocking later" design). Add `ChatErrorCode.CHAT_FROZEN` to `brnr-contracts`; `ChatGateway.onClientHello` and `onSendMessage` check this flag early and reject with it. On block, the endpoint also force-disconnects existing sockets in `chat:{chatId}` (`server.in(room).fetchSockets()` — the pattern already used in `maybeSessionExpire`) except the blocker's own.

**Client integration:** "Block" sits next to "Report" in the same header/long-press menu, mobile and web. Confirmed via a destructive-action confirm step (reusing existing danger-styled sheet patterns from `design-v2-plan.md`'s `PanicWipe` confirmation flow) since it immediately ends the session for both parties.

Neither report nor block requires changes to `@brnr/crypto`, the wire message format, or the 1:1 audit-pending code paths — both are additive REST surface plus one new gateway-side guard clause, which keeps them off the audit's critical path.

---

## 5. Codebase Remediation

### 5.1 Dual navigation stacks — resolved, low-risk

**✅ DONE — 2026-07-14, commit `59a0a13`.** `App.tsx`, `index.ts`, and `src/app/AppView.tsx` deleted; `src/app/types.ts` kept (still consumed by live code) with the matchmaking variant removed. Diffed against `app/_layout.tsx` for behavior parity before deletion; `.storybook/` confirmed not dependent on `App.tsx`. No automated mobile e2e suite exists (as flagged below), so this relied on the diff-parity check plus `verify` rather than a smoke-test suite — noting that honestly rather than overclaiming coverage.

Confirmed directly: `brnr-mobile/package.json` sets `"main": "expo-router/entry"`. This means Expo's bundler entry point is **`app/_layout.tsx`** (and its child routes `app/index.tsx`, `app/start.tsx`, `app/chat/[chatId].tsx`) via the `expo-router` plugin declared in `app.json`. `brnr-mobile/index.ts` — which calls `registerRootComponent(App)` against the root `App.tsx` — is **not** the active entry point under this `main` config; it is a legacy artifact from before the Expo Router migration and is dead code in the current build, not a live parallel path a runtime decision toggles between.

**Recommendation:** delete `App.tsx`, `index.ts`, `src/app/AppView.tsx`, and `src/app/types.ts` outright once Phase 0's matchmaking removal touches both files (per the product doc's file list, both already get `useMatchmaking` stripped — good forcing function to finish the job in the same pass rather than leaving dead code with matchmaking removed from it). Before deleting, diff `App.tsx` against `app/_layout.tsx` for any hook usage or behavior present only in the legacy file (both already import the same `useAppBootstrap`, `useChatSession`, `useCaptureProtection` hooks, suggesting close parity, but this must be verified line-by-line, not assumed) and port anything missing into `_layout.tsx` first. Confirm `.storybook/` config doesn't reference `App.tsx` as its own entry before deleting (Storybook commonly uses an independent entry and may need updating separately, not skipping). This resolves the concern flagged in both the product and T&S docs before Rooms adds `app/room/[roomId].tsx` as a third screen type.

### 5.2 Other structural debt

Deliberately narrow finding here: beyond the navigation duality, no comparable structural debt was found reading `brnr-api/src/chat/`, `brnr-api/src/redis/`, and `brnr-contracts/src`. Two smaller coupling points are worth noting, not fixing preemptively:

- `BrnrChatAvailabilityResponseDto.participantCount` is typed `0 | 1 | 2` and `ChatsService.getAvailability` hardcodes `Math.min(distinctUserIds.size, 2)` — this is 1:1-specific by design and must **not** be silently generalized for Rooms; Rooms needs its own `room/:roomId/availability` endpoint and DTO rather than widening this one's type, to avoid accidentally changing 1:1 semantics.
- The in-memory, per-process `wsRate` limiter (`chat.gateway.ts`) is explicitly documented as a v1/single-instance tradeoff. It is fine to keep accepting for now (matches the "personal-machine hosting is intentional" mandate), but any future move to multi-instance hosting would need this — and the report-endpoint limiter proposed in Section 4.1, which shares the same limitation — unified into a Redis-backed limiter together. Flagged, not urgent.

---

## 6. External Audit Plan

**Engagement 1 — 1:1 `@brnr/crypto` implementation audit (closes OQ6).** Scope: the X3DH bootstrap and Double Ratchet implementation in `@brnr/crypto`, plus its integration points in `ChatGateway` (prekey bundle handling, one-time-prekey consumption, nonce/replay handling). Comparable in shape to Trail of Bits' 2022 SimpleX engagement (2 engineers, 1 week, implementation-focused). Budget low-to-mid five figures USD; get direct quotes from 2–3 boutique firms rather than anchoring on SimpleX's undisclosed price. **This gates Phase 3 (Rooms) per the product doc — do not start Room engineering in earnest before this is at minimum scheduled with no open P0/P1s expected**, since Rooms' entire value proposition depends on the pairwise primitive being trustworthy.

**Engagement 2 — group-protocol design review (gates Rooms' flag removal, not its initial build).** Scope: is pairwise-fan-out correctly composed (session isolation across pairs, invite-link/roster security, join/leave state handling, the client-side multicast logic's failure modes) — a design/composition review, not a new-primitive review, since no new cryptography is introduced. Comparable to SimpleX's 2024 engagement (1 week, design-focused, likely narrower and cheaper than Engagement 1). Sequence this **after** Phase 3 ships behind a flag with real usage — reviewing a shipped, exercised implementation is more useful and cheaper than reviewing a paper design, and it matches the product doc's own Phase 3 exit criterion ("invite-link flow security-reviewed... before flag removed").

**Do not scope a third engagement for MLS or Sender Keys now.** Per Section 2.1, neither is buildable to an auditable state on this horizon; commissioning an audit for code that shouldn't exist yet would be premature spend.

---

## 7. Phased Action Plan

Phases below are engineering-workstream phases (prefixed **E**), cross-referenced against product doc phases (**P0–P5**, §7) and T&S doc phases (**T0–T4**, §6). They do not need identical numbering — cross-references make dependency explicit.

**E0 — Dual-navigation resolution — ✅ DONE (2026-07-14, `59a0a13`)** *(bundled into P0's decommission pass)*
*Entry:* P0 accepted (mandate). *Depends on:* nothing else.
*Exit:* `app/_layout.tsx` confirmed sole canonical entry; `App.tsx`, `index.ts`, `src/app/AppView.tsx`, `src/app/types.ts` deleted; no behavior regression verified by manual smoke pass (mobile has no e2e suite today — flag this explicitly rather than claiming automated coverage that doesn't exist).

**E1 — Report & Block foundation — ✅ DONE (2026-07-14)** *(implements T1)*
*Entry:* P0 complete (chat surface stable), E0 complete (one canonical mobile screen to add UI to).
*Exit:* `POST /chats/:chatId/reports` and `POST /chats/:chatId/block` live — ✅ (`brnr-api/src/chat/reports.service.ts`, `block.service.ts`, wired into `ChatsController`); `ChatErrorCode.CHAT_FROZEN` added — ✅, enforced in `ChatGateway.onClientHello`/`putMessage`, plus a new `disconnectRoomExcept` sweep on block; local block-list shipped mobile + web — ✅ (`sha256(chatId)`, capped at 200 entries, checked at every join path before any server round-trip); report preview-before-send UI shipped mobile + web — ✅ (`ReportSheet`/`ChatActionsSheet` on mobile — a `BottomSheet`-based menu replaced the old `ActionSheetIOS`/`Alert.alert` pattern since Android silently drops menu items past three; `ReportModal` on web); existing `chat.gateway.spec.ts` and `ReportConcern` behavior unmodified and green — ✅, plus new regression tests for `CHAT_FROZEN` added to the same spec; rate limits tuned per §4.1 — ✅ 3/day report, 10/hour block (note: `@nestjs/throttler` v6's `ttl` is milliseconds, not seconds, as the existing `getAvailability` endpoint's `ttl: 60` assumed — corrected for the two new endpoints; the pre-existing endpoint's units were left as found, out of scope for this pass).
One deliberate spec deviation, called out here rather than silently: report-bundle at-rest encryption uses a hand-written `class-validator` custom constraint (`IsReportedMessageArray` in `brnr-contracts/src/rest/reports.dto.ts`) instead of the `@ValidateNested()`/`@Type()` nested-DTO pattern §4.1 implicitly assumed — `class-transformer`'s `@Type()` calls `Reflect.getMetadata` unconditionally at class-decoration time, which throws unless `reflect-metadata` is already loaded. That's true in `brnr-api`'s Nest bootstrap but not guaranteed in `brnr-mobile`/`brnr-web` bundles or plain test files importing `@brnr/contracts`, and it broke exactly that way the first time it was tried. The custom constraint validates the same shape without the dependency.

**E2 — 1:1 crypto external audit engagement** *(implements P1, closes OQ6)*
*Entry:* P0 complete. Can run in parallel with E1.
*Exit:* Engagement 1 (§6) scheduled or complete; no open P0/P1 findings against `@brnr/crypto`.

**E3 — Ephemeral Rooms engineering** *(implements P3)*
*Entry:* E2 exit criteria met (audit complete or no-open-P0/P1, per product doc's explicit gate) **and** a cryptographer/security-reviewer sign-off on the pairwise-fan-out spec in Section 3 specifically (the product doc's own open question — this document proposes a spec, it does not substitute for that sign-off).
*Exit:* `RoomGateway`, `RoomRosterRepo`/`RoomStoreService`, invite-link generation/redemption, ≤8 cap enforcement, and duration-based self-destruct shipped behind a flag; Report/Block (E1) extended to cover Rooms' N-ary roster (block-freeze and report-bundle logic generalize cleanly since both are chat/room-agnostic REST calls keyed on an ID).

**E4 — Group-protocol audit engagement** *(gates P3's flag removal)*
*Entry:* E3 shipped behind a flag with real usage.
*Exit:* Engagement 2 (§6) complete; no open P0/P1 findings; flag removed.

**E5 — Sender Keys/MLS re-evaluation** *(implements P5, informed by P4)*
*Entry:* P4 PMF data indicates Rooms usage/retention justifies moving beyond O(n²) fan-out's bandwidth/state cost.
*Exit:* N/A — this phase re-runs Section 2's tradeoff analysis against then-current library maturity and BRNR's actual usage data; it does not commit to Sender Keys or MLS today.

---

## 8. Open Questions / Risks

- **Cryptographer sign-off on pairwise fan-out is still outstanding.** This document proposes and refines the spec (Section 3) but is not itself the security review the product doc calls for before Phase 3/E3 starts in earnest. Treat E3's entry criteria as not yet met.
- **Client-side multicast complexity is real, not cosmetic.** Up to 7 concurrent ratchet states per participant, partial-delivery failure handling (5 of 7 recipients ack, 2 don't — what does the UI show?), and reconnect/resync logic all need real design work beyond what this document specifies at the protocol level. This is the product doc's own flagged risk, restated with more precision: the risk isn't "does fan-out work cryptographically" (it does, it's reused Double Ratchet), it's "is the client state machine that manages N sessions simultaneously correctly built and tested."
- **Report-bundle at-rest encryption key custody is unresolved.** Section 4.1 requires an application-level encryption key for report bundles (a genuinely new category of server-held secret — BRNR has never needed to protect plaintext at rest before, since message bodies are already ciphertext). Where this key lives (env var, OS keychain on the personal-machine host) is a concrete decision needed before E1 ships, not an infra question this document can wave off under the "ignore hosting/infra" instruction — key custody is a security design decision even when hosting is out of scope.
- **`chat:{chatId}:frozen` introduces BRNR's first "canonical chat record" concept.** Today TTL is tracked independently per-message and per-roster-entry with no single source of truth; deriving the freeze TTL correctly (via `RedisService.ttl()` against the existing `kTtl` key) needs careful implementation and testing against `sessionExpire`/`isChatSessionTtl`'s existing TTL-option ("session") edge case, where there may be no fixed TTL to read at all.
- **MLS/Sender Keys library immaturity is a moving target.** The TypeScript/WASM tooling landscape assessed in Section 2.1 is genuinely early-stage as of mid-2026; E5's re-evaluation should not assume today's immaturity holds — Wire's and Google/Apple's 2025–2026 production MLS rollouts suggest the ecosystem is moving quickly, and a 2027+ re-check could find a materially different, more buildable landscape.

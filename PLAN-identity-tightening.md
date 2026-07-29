# Plan: Identity Subsystem Tightening (device-ID fix, chat-level nickname, canonical chat record, identity-confidence signal)
> Status: PROPOSED
> Scale: Standard
> Estimated effort: 3–4 days
> Created: 2026-07-29
> Author: (session)

## Goal

Four independent, additive changes to BRNR's identity subsystem, all shippable together:

1. Same-device rejoin (including block/report authorization) no longer fails or misattributes messages after a browser/tab restart, because roster continuity and block authorization are keyed on the durable `deviceId` instead of the session-scoped `userId`. Verified by: closing the tab, reopening, rejoining the same chat code, and successfully sending/blocking without a `BAD_PAYLOAD`/`403` — see `brnr-api/src/chat/chat.gateway.ts:558-572` and `brnr-api/src/chat/block.service.ts:28-31`.
2. A device whose IndexedDB identity write silently failed no longer re-mints a fresh `deviceId` without warning — failures are retried and surfaced, not swallowed. Verified by: simulating an IndexedDB failure and observing a visible non-blocking notice instead of silent new-identity creation.
3. Either participant in a chat can set a nickname visible only within that chat, non-persistent beyond the chat's own TTL, with no crypto role and no cross-chat linkage. Verified by: setting a nickname, seeing it rendered for the peer live, and confirming it never appears in another chat or after the chat's TTL expires.
4. Chat-level scalar state (TTL option, wiped, frozen) is read from and written to one Redis key per chat instead of three independently-expiring keys. Verified by: `redis-cli keys` for a chat shows one `chat:{chatId}:record` key instead of `chat:{chatId}:ttl` / `:wiped` / `:frozen`, and all existing wipe/freeze/TTL behavior is unchanged.
5. The web client shows a small, honest signal for whether this session's device identity was recognized from a prior visit or is newly minted.

## Background

A prior research pass (see conversation history — no separate doc) traced a user-reported bug ("I see old messages as if they came from someone else after rejoining") to a structural gap: `deviceId` is minted once and persisted in IndexedDB (survives browser restart), while the burner `userId` lives only in `sessionStorage` (dies on tab close). Two server-side checks assume these travel together and don't: the chat-roster conflict check (`chat.gateway.ts:558-572`) and block authorization (`block.service.ts:28-31`), both compare against `userId`. A same-device rejoin after a tab/browser restart mints a fresh `userId` while `deviceId` is unchanged, so both checks spuriously fail. Separately, `brnr-web/src/crypto/webE2ee.ts`'s IndexedDB wrapper (`openDb`/`idbGet`, lines 63-93) swallows all errors and never resets its cached failed-open promise, so a single transient IndexedDB failure silently and permanently disables identity persistence for the rest of the tab session, and `getOrCreateIdentity()` (lines 200-242) mints a brand-new `deviceId` with no warning when this happens — the closest literal match to the reported symptom.

Separately, `docs/relaunch/03-engineering-architecture.md:137` already flags that BRNR has no single canonical per-chat entity: TTL, wiped, and frozen state are three independently-TTL'd Redis keys (`chatTtlKey`, `chatWipeKey`, `chatFrozenKey` in `brnr-api/src/messages/redis-keys.ts`) read/written ad hoc across `message-store.service.ts`. This plan consolidates those three into one record as prerequisite groundwork before adding more chat-scoped state (nicknames included), without touching the roster (which stays a separate, per-participant repo).

BRNR's product thesis is explicitly "zero-identity, ephemeral-by-default" (`docs/relaunch/01-product-strategy.md`) and the T&S/legal model explicitly relies on there being no persistent, cross-chat identity (`docs/relaunch/02-trust-safety-compliance.md §3.2`). Every task below was scoped to leave that thesis intact: `userId` remains exactly as ephemeral as it is today; only its (mis)use as a continuity/authorization key is removed in favor of `deviceId`, which was already the de facto stable identity (`participantId === deviceId` since before the current codebase's history, per `useChatSession.ts:174`). The nickname is chat-scoped, ephemeral, and non-cryptographic by design.

## Non-Goals

- Not in scope: global/persistent username or any persistent user account. `userId` (burner auth) keeps its current session-scoped lifetime unchanged.
- Not in scope: device fingerprinting (canvas/audio/font) as an identity-recovery mechanism. Explicitly rejected — it would reintroduce cross-session tracking capability that contradicts BRNR's stated zero-telemetry positioning and the T&S doc's "no persistent identity" premise.
- Not in scope: the double-ratchet session-state TTL mismatch (`sessionStorage` vs. IndexedDB durability gap causing stale-ratchet decrypt failures on some rejoins). Confirmed related but explicitly deferred by the user.
- Not in scope: fixing the adjacent push-notification token orphaning issue, where a `userId` churn across sessions orphans the push token registered under the old `userId` composite key (`brnr-api/src/devices/repos/device.repo.ts`'s `${userId}:${deviceId}` keying). Noted under Open Questions as a residual, related gap.
- Not in scope: mobile app *feature* parity (`brnr-mobile/`). The nickname UI and identity-confidence signal are web-only for this pass. The one required mobile change is a compatibility fix, not new feature work: `brnr-mobile/src/hooks/useChatSession.ts#blockChat` (line 1208) calls the same `POST /chats/:chatId/block` endpoint whose request DTO gains a required `deviceId` field in this plan (see Phase 1) — that call site must be updated in the same pass or mobile's block flow breaks at the type level and at runtime.
- Not in scope: migrating `InMemoryBurnerUserRepo` to Postgres (tracked separately, explicitly deferred per existing `// TODO(Epic later)` comment).
- Not in scope: rewriting the message/tombstone ZSET storage. Only the three scalar chat-level flags (ttl/wiped/frozen) are consolidated — message and tombstone indices remain separate per-item collections, which is the correct data shape for them.

## Technical Design

### Overview

```
Browser tab restart (userId churns, deviceId persists)
        │
        ▼
ClientHello { deviceId, participantId, accessToken(userId) }
        │
        ▼
chat.gateway.ts: roster conflict check
   BEFORE: reject if existingParticipant.userId !== userId  ← spurious reject
   AFTER:  reject if existingParticipant.deviceId !== dto.deviceId  ← only real identity mismatch

Block/report REST call
        │
        ▼
block.service.ts: authorization check
   BEFORE: reject if entry.userId !== callerUserId  ← spurious reject
   AFTER:  reject if entry.deviceId !== callerDeviceId (deviceId verified via DeviceRepo
           against the caller's *current* JWT userId, so it can't be spoofed)

Web IndexedDB identity store
   BEFORE: open failure → cached rejected promise forever → every future op silently no-ops
           → getOrCreateIdentity() silently mints a new deviceId, no warning
   AFTER:  open failure → cached promise reset → next call retries
           → identity write is verified by readback
           → UI surfaces "new device identity" vs. "recognized" instead of staying silent

Chat-level scalar state (Redis)
   BEFORE: chat:{id}:ttl, chat:{id}:wiped, chat:{id}:frozen — 3 independent keys/TTLs
   AFTER:  chat:{id}:record — 1 key, 1 JSON blob, TTL semantics unchanged

Nickname (new, chat-scoped)
   Web UI → chat:set_nickname (WS) → ChatRosterRepo.setNickname() → chat:nickname_updated (WS, room broadcast)
   Stored on the roster entry (participant-scoped), never on the chat record (chat-scoped) —
   nicknames belong to a participant within one chat, not to the chat itself.
```

### Key Components

| Component | File / Path | Change Type | Notes |
|-----------|-------------|-------------|-------|
| Roster conflict check | `brnr-api/src/chat/chat.gateway.ts:558-572` | Modify | Drop `userId` comparison, keep `deviceId` comparison only |
| Block authorization | `brnr-api/src/chat/block.service.ts` | Modify | Compare `entry.deviceId` instead of `entry.userId`; inject `DeviceRepo` to verify the claimed `deviceId` |
| Block request DTO | `brnr-contracts/src/rest/block.dto.ts` | Modify | Add required `deviceId: string` (`@IsUUID()`) field |
| Block controller | `brnr-api/src/chat/chats.controller.ts` | Modify | Pass `dto.deviceId` through to `BlockService.block()` |
| Block client call | `brnr-web/src/hooks/useChatSession.ts` (`blockCurrentChat`) | Modify | Include `deviceId` in the `BlockChatRequestDto` payload |
| IndexedDB open/retry | `brnr-web/src/crypto/webE2ee.ts` (`openDb`, `idbGet`/`idbSet`) | Modify | Reset `dbPromise` on failure so later calls retry instead of permanently no-op-ing |
| Identity mint + verify | `brnr-web/src/crypto/webE2ee.ts` (`getOrCreateIdentity`) | Modify | Verify-by-readback after writing a newly minted identity; expose identity-confidence state |
| Identity confidence signal | `brnr-web/src/crypto/webE2ee.ts` (new export), `brnr-web/src/hooks/useChatSession.ts`, `brnr-web/src/components/chat/ChatHeader.tsx` | New / Modify | `"recognized" \| "new" \| "unavailable"` surfaced as a small UI affordance |
| Chat-level record | `brnr-api/src/messages/chat-record.repo.ts` | New | Owns one Redis key per chat for `{ttlOption, wiped, wipedAt, frozen}` |
| Redis key helpers | `brnr-api/src/messages/redis-keys.ts` | Modify | Replace `chatTtlKey`/`chatWipeKey`/`chatFrozenKey` with `chatRecordKey` |
| Message store internals | `brnr-api/src/messages/message-store.service.ts` | Modify | Delegate TTL/wipe/frozen reads+writes to `ChatRecordRepo`; public method signatures unchanged |
| Messages module wiring | `brnr-api/src/messages/messages.module.ts` | Modify | Provide/export `ChatRecordRepo` |
| Nickname limit constant | `brnr-contracts/src/limits.ts` | Modify | Add `NICKNAME_MAX_LEN` |
| Nickname WS contract | `brnr-contracts/src/ws/chat.types.ts`, `chat.events.ts` | Modify | Add `SetNicknamePayload`, `NicknameUpdatedPayload`, `ChatEvents.SetNickname`/`NicknameUpdated`, `nickname?` on `ChatParticipantPayload` |
| Nickname DTO | `brnr-api/src/chat/dto.ts` | Modify | Add `SetNicknameDto` |
| Roster entry + repo | `brnr-api/src/presence/chat-roster.repo.ts` | Modify | Add `nickname?: string` to `ChatRosterEntry`; add `setNickname()` method; include in `listPublic()` |
| Gateway nickname handler | `brnr-api/src/chat/chat.gateway.ts` | Modify | New `@SubscribeMessage(ChatEvents.SetNickname)` handler, rate-limited |
| Nickname client state | `brnr-web/src/hooks/useChatSession.ts` | Modify | `myNickname`/`peerNickname` state, `setNickname()` callback, sessionStorage hydration |
| Nickname UI (self) | `brnr-web/src/components/settings/SettingsDrawer.tsx` | Modify | New "Your nickname in this chat" input, chat-scoped |
| Nickname UI (peer) | `brnr-web/src/components/chat/ChatHeader.tsx`, `brnr-web/src/components/chat/MessageBubble.tsx` | Modify | Show peer nickname in header subtitle and above first bubble of a peer's message group |
| Tests | `brnr-api/src/chat/chat.gateway.spec.ts`, `block.service.spec.ts`, `brnr-api/src/messages/message-store.service.spec.ts`, `brnr-api/src/presence/chat-roster.repo.spec.ts` (new if absent) | Modify / New | Cover every behavioral change below |

### Data Model Changes

- `ChatRosterEntry` (`brnr-api/src/presence/chat-roster.repo.ts:12-20`): add optional `nickname?: string`.
- `ChatParticipantPayload` (`brnr-contracts/src/ws/chat.types.ts:172-177`): add optional `nickname?: string`.
- New `ChatRecord` type (`brnr-api/src/messages/chat-record.repo.ts`): `{ ttlOption?: string; wiped: boolean; wipedAt?: string; frozen: boolean }`, stored as one JSON value under `chat:{chatId}:record`, replacing the three independent keys. No new Redis primitive required — uses the existing `setJsonEx`/`getJson` the service already relies on.
- `BlockChatRequestDto` (`brnr-contracts/src/rest/block.dto.ts`): add required `deviceId: string`.

### API / Interface Changes

- New WS event `ChatEvents.SetNickname = "chat:set_nickname"` (client → server): `{ chatId, participantId, nickname }` (empty string clears it).
- New WS event `ChatEvents.NicknameUpdated = "chat:nickname_updated"` (server → room, including sender): `{ chatId, participantId, nickname }`.
- `POST /chats/:chatId/block` request body gains a required `deviceId` field — this is a breaking change to the block endpoint's contract, but it is only consumed by `brnr-web` and `brnr-mobile` clients in this same monorepo, both updated in this plan (mobile's block call, if any, is out of scope per Non-Goals — confirm at implementation time whether `brnr-mobile` calls this endpoint at all; if it does, its request body must also be updated for the endpoint to keep working for mobile callers).
- `ChatGateway.onClientHello`'s roster-conflict rejection no longer fires on `userId` mismatch alone — only on `deviceId` mismatch. This is a behavior loosening: a scenario that previously hard-failed now succeeds. No caller-visible signature change.

### Key Decisions

1. **Fix the device-ID bug by dropping `userId` from continuity/authorization checks, not by making `userId` more durable.** Rationale: making `userId` durable (e.g., a long-lived cookie) would re-create a persistent account by the back door, undermining the zero-identity thesis the docs treat as load-bearing. `deviceId` was already the de facto stable identity (`participantId === deviceId`); the checks were simply checking the wrong field. Alternative considered: extend `userId` durability to match `deviceId` — rejected for the reason above.
2. **Verify the block-request `deviceId` against `DeviceRepo` rather than trusting the client's claim outright.** Rationale: unlike `chat.gateway.ts`'s WS hello (which already verifies `deviceId` via `DeviceRepo.getByUserDevice` before setting `client.data.deviceId`), the REST block endpoint has no equivalent verification step today. Trusting an unverified client-supplied `deviceId` would let any authenticated caller claim any device's roster slot. `DeviceRepo.getByUserDevice(callerUserId, deviceId)` returning a non-revoked record proves the claimed `deviceId` belongs to the caller's *current* authenticated session (since `ensureAuth()` on the client always re-registers the persisted `deviceId` under whatever `userId` is currently active — see Background).
3. **Nickname lives on the roster entry, not the new chat record.** Rationale: a nickname is inherently participant-scoped (each participant sets their own), while the chat record holds chat-level scalar state shared by all participants. Folding it into the chat record would mean storing a `Record<participantId, string>` inside a single JSON blob with no independent TTL-per-participant semantics — messier than reusing the roster entry, which is already participant-keyed and already carries `e2eeBundleAvailable` as comparable per-participant metadata.
4. **Chat record consolidation stays internal to `message-store.service.ts` and `redis-keys.ts`.** Rationale: `setChatTtl`/`getChatTtlSec`/`isChatSessionTtl`/`isChatWiped`/`isChatFrozen`/`ensureChatNot*`/`freezeChat`/`panicWipe`'s public signatures are unchanged, so `chat.gateway.ts`, `block.service.ts`, and `chats.controller.ts` need zero changes for this part. This keeps the "canonicalize a chat record" work low-blast-radius per the explicit scoping constraint, while still genuinely replacing 3 independently-expiring Redis keys with 1.
5. **Nickname persisted client-side in `sessionStorage`, not IndexedDB.** Rationale: matches the existing, already-documented storage tier for chat-scoped-but-ephemeral state (double-ratchet session state uses the same tier — see `webE2ee.ts:1-8`'s own doc comment). A nickname must not outlive the chat's own ephemeral nature, and IndexedDB is reserved for state that must survive a full browser restart (device identity, TOFU pins) — a nickname explicitly should not survive that long by design.
6. **Identity-confidence signal is UI-only, not a new persisted field.** Rationale: it is derived at runtime from whether `getOrCreateIdentity()` found an existing stored identity vs. minted a new one this session; nothing needs to be written to Redis or IndexedDB beyond the identity that's already stored.

## Alternatives Considered

| Option | Pros | Cons | Why Rejected |
|--------|------|------|--------------|
| Extend `userId` durability (e.g. persistent cookie) to fix rejoin | Smaller diff to `chat.gateway.ts`/`block.service.ts` | Re-creates a persistent, cross-session account; undermines zero-identity thesis and the T&S "no persistent identity" premise | Contradicts explicit product/legal positioning in `docs/relaunch/` |
| Trust client-supplied `deviceId` in block request without `DeviceRepo` verification | Simpler `BlockService` | Lets any authenticated caller claim any `deviceId`, defeating the point of moving auth to device identity | Would trade a real bug for a real vulnerability |
| Fold nickname into the new `ChatRecord` (chat-level) instead of the roster entry | One fewer repo touched | Nickname is inherently per-participant, not per-chat; would require an internal `Record<participantId,string>` map with no independent expiry, duplicating what the roster entry already is | Roster entry is the correct home structurally |
| Full migration of message/tombstone ZSETs into the chat record too | "Fully" canonical in one shot | Large blast radius across `putMessage`/`deleteMessage`/`burnMessage`/`sync`; ZSETs are the right data shape for growing collections, a single JSON blob is not | Explicitly excluded by the user's own scoping note ("without a large blast-radius rewrite") |
| Device fingerprinting (canvas/audio) as identity-recovery fallback for IndexedDB failures | Could theoretically re-identify a device across a wipe | Directly contradicts zero-telemetry positioning; browsers increasingly block/flag it; re-introduces the exact cross-session tracking surface the docs argue against | Explicitly ruled out by the user going in |

## Work Breakdown

### Phase 1: Device-ID fix (~1 day)
- [ ] Update `chat.gateway.ts:558-572` roster-conflict check to compare `existingParticipant.deviceId !== dto.deviceId` only, dropping the `userId` comparison — AC: a WS integration test simulates two `ClientHello`s for the same `participantId`/`deviceId` under two different `userId`s and asserts no `BAD_PAYLOAD` disconnect; a test with matching `userId` but a *different* `deviceId` still gets rejected.
- [ ] Add `deviceId: string` (`@IsUUID()`) to `BlockChatRequestDto` in `brnr-contracts/src/rest/block.dto.ts` — AC: `class-validator` rejects a block request missing/malformed `deviceId`.
- [ ] Update `chats.controller.ts#blockChat` to pass `dto.deviceId` to `BlockService.block()` — AC: type-checks, `BlockService.block()` signature includes `deviceId`.
- [ ] Update `block.service.ts` to inject `DeviceRepo`, verify `getByUserDevice(callerUserId, deviceId)` returns a non-revoked record, then authorize via `entry.deviceId !== deviceId` instead of `entry.userId !== callerUserId` — AC: unit test — same-device block succeeds after simulated `userId` churn (roster entry has stale `userId`, current `deviceId` still matches); a caller presenting an unregistered/mismatched `deviceId` gets `403`.
- [ ] Update `brnr-web/src/hooks/useChatSession.ts#blockCurrentChat` to include `deviceId: identityRef.current.deviceId` in the request — AC: network payload inspected in a manual test includes `deviceId`.
- [ ] Update `brnr-mobile/src/hooks/useChatSession.ts#blockChat` (line 1208) to include `deviceId: latest.deviceId` (from `sessionStore.getSnapshot()`, mirroring how `participantId` is already read there) in the `blockChatRequest(chatId, { participantId, deviceId })` call — AC: TypeScript compiles against the updated `BlockChatRequestDto`; mobile's block flow is exercised in a manual test against a local API instance.
- [ ] Fix `openDb()` in `brnr-web/src/crypto/webE2ee.ts:63-78` to reset `dbPromise = null` in the `onerror`/catch path so a later call retries instead of reusing a permanently-rejected promise — AC: unit test — force `indexedDB.open` to fail once then succeed; assert a second `idbGet` call after the first failure succeeds rather than silently returning `null` forever.
- [ ] Add verify-by-readback in `getOrCreateIdentity()` after `idbSet(IDENTITY_KEY, stored)`: re-read the key and confirm it matches before returning `identityCache` — AC: unit test — mock `idbSet` to silently no-op (simulating a swallowed write failure) and assert the function throws or falls back to an explicit "unavailable" state rather than returning a cached identity that isn't actually persisted.
- [ ] Export an identity-confidence signal from `webE2ee.ts` (e.g. `export function getIdentityConfidence(): "recognized" | "new" | "unavailable"`, populated by `getOrCreateIdentity()` based on whether `idbGet(IDENTITY_KEY)` found an existing record, minted a new one, or IndexedDB was entirely unusable) — AC: unit tests cover all three branches.
- [ ] Surface the signal in `useChatSession.ts` state and render it as a small, dismissible, non-blocking notice in `ChatHeader.tsx` only for the `"new"`/`"unavailable"` cases (no UI noise for the common `"recognized"` case) — AC: manual test — clear IndexedDB via devtools, load a chat, see the notice; reload again, notice does not appear.

### Phase 2: Canonical chat record (~1 day)
- [ ] Create `brnr-api/src/messages/chat-record.repo.ts` with a `ChatRecord` type and a `ChatRecordRepo` exposing `get(chatId)`, `setTtlOption(chatId, ttlOption)`, `markWiped(chatId, wipedAt)`, `markFrozen(chatId)`, `getRemainingTtlSec(chatId)`, backed by one `redis.setJsonEx`/`getJson` call against a single `chatRecordKey(prefix, chatId)` — AC: unit tests for each method against the existing in-memory `RedisService` test double.
- [ ] Replace `chatTtlKey`/`chatWipeKey`/`chatFrozenKey` in `brnr-api/src/messages/redis-keys.ts` with a single `chatRecordKey` — AC: no remaining references to the three old key functions anywhere in `brnr-api/src`.
- [ ] Rewrite `message-store.service.ts`'s `setChatTtl`, `getChatTtlSec`, `isChatSessionTtl`, `isChatWiped`, `isChatFrozen`, `freezeChat`, and the wipe-flag write inside `panicWipe` to delegate to `ChatRecordRepo`, preserving exact current external behavior (same EX semantics: record TTL stays `MESSAGE_TTL_SEC` in the common case, and `freezeChat` still computes remaining TTL and re-applies it as the record's EX) — AC: `message-store.service.ts`'s public method signatures are byte-identical to before; existing behavioral tests in `message-store.service.spec.ts` pass unmodified except the one assertion referencing `chatWipeKey` directly, which is updated to reference `chatRecordKey`.
- [ ] Wire `ChatRecordRepo` into `brnr-api/src/messages/messages.module.ts` providers/exports — AC: Nest DI resolves `MessageStoreService` with `ChatRecordRepo` injected, app boots.
- [ ] Run full `message-store.service.spec.ts` suite and fix any assertions broken by the internal storage change — AC: `npm test` (or repo's equivalent) green for this file.

### Phase 3: Chat-level nickname (~1.5 days)
- [ ] Add `NICKNAME_MAX_LEN` (24) to `brnr-contracts/src/limits.ts` — AC: exported and importable from `@brnr/contracts`.
- [ ] Add `SetNicknamePayload`/`NicknameUpdatedPayload` types and `nickname?: string` on `ChatParticipantPayload` in `brnr-contracts/src/ws/chat.types.ts`; add `ChatEvents.SetNickname`/`ChatEvents.NicknameUpdated` in `chat.events.ts` — AC: contracts package builds; both events appear in the `ChatEvents` const and nowhere else as raw string literals (per the file's existing guardrail comment).
- [ ] Add `SetNicknameDto` to `brnr-api/src/chat/dto.ts` (chatId regex, participantId regex, nickname `@IsString() @MaxLength(NICKNAME_MAX_LEN)`, allow empty string) — AC: `class-validator` rejects an over-length nickname and a malformed `chatId`/`participantId`.
- [ ] Add `nickname?: string` to `ChatRosterEntry` and a `setNickname(chatId, participantId, nickname)` method to `ChatRosterRepo` that merges into the existing entry (preserving `joinedAt`/TTL) and no-ops if the entry doesn't exist; include `nickname` in `listPublic()` — AC: unit test — set nickname on an existing entry, `listPublic()` reflects it; set on a non-existent participant, no entry is created.
- [ ] Add `@SubscribeMessage(ChatEvents.SetNickname)` handler to `chat.gateway.ts`: rate-limited (e.g. 10/60s via existing `wsAllow`), validates `dto.chatId`/`dto.participantId` match `client.data`, calls `roster.setNickname()`, broadcasts `ChatEvents.NicknameUpdated` to the whole room including the sender (`this.server.to(room).emit(...)`, not `client.to(room)`, so other tabs on the same device also see the update) — AC: integration test — client emits `SetNickname`, both the sender's and a second connected client's sockets receive `NicknameUpdated` with the expected payload.
- [ ] Add `myNickname`/`peerNickname` to `ChatSessionState` in `useChatSession.ts`; add a `setNickname(nickname: string)` callback that trims/caps client-side, emits the WS event, optimistically updates `myNickname`, and writes to `sessionStorage` under `brnr.web.nickname.${chatId}`; hydrate `myNickname` from `sessionStorage` on mount and re-emit after a successful `ServerHello` if present; populate `peerNickname` from the roster entry in `ServerHello`/`ParticipantJoined` and update it live on `NicknameUpdated` — AC: manual test — set a nickname, reload the tab (same session), nickname is retained without re-entering it; close and reopen the tab (new session), nickname prompt is empty again.
- [ ] Add a "Your nickname in this chat" input to `SettingsDrawer.tsx` (already `chatId`-scoped), wired to `setNickname` — AC: typing and submitting updates `myNickname` and is visible to a second connected client within the same manual test session.
- [ ] Render `peerNickname` (when set) in `ChatHeader.tsx`'s subtitle area and above the first bubble of a peer's message group in `MessageBubble.tsx` (using the existing `isFirst` prop as the group-boundary hook), falling back to current behavior (no label) when unset — AC: visual check in both light/dark theme; unset nickname shows no regression from current UI.

### Phase 4: Verification, commit, deploy (~0.5 day)
- [ ] Run typecheck, lint, and full test suites for `brnr-contracts`, `brnr-api`, `brnr-web` — AC: all green.
- [ ] Manual smoke test of the full same-device-rejoin scenario end-to-end (close tab, reopen, rejoin, send message, block) against a local dev server — AC: no `BAD_PAYLOAD`/`403`, message attribution correct.
- [ ] Manual smoke test of nickname set/edit/clear between two browser sessions in the same chat — AC: live update observed on both sides.
- [ ] Commit and push per user instruction.
- [ ] Rebuild and restart all running servers (confirm current PM2/launchd setup per `scripts/server-setup.sh` before restarting) — AC: `pm2 status` shows all processes online post-restart; `brnr-web` responds on port 4174.

## Milestones

| Milestone | Deliverable | Acceptance Criteria | Estimate |
|-----------|-------------|---------------------|----------|
| M1: Device-ID fix shippable | Phase 1 complete | Same-device rejoin/block survive a simulated `userId` churn in tests | Day 1 |
| M2: Chat record consolidated | Phase 2 complete | `message-store.service.spec.ts` green against single-key storage | Day 2 |
| M3: Nicknames live | Phase 3 complete | Two-client manual test shows live nickname updates | Day 3.5 |
| M4: Shipped | Phase 4 complete | Pushed to remote, servers restarted and healthy | Day 4 |

## Testing Strategy

- **Unit tests**: `chat.gateway.spec.ts` (roster-conflict comparison logic), `block.service.spec.ts` (device-based authorization, including the "stale roster `userId`, matching `deviceId`" case and the "unregistered `deviceId`" rejection case), `message-store.service.spec.ts` (existing suite re-run against the consolidated record; explicitly test `freezeChat` still computes correct remaining-TTL EX after consolidation), `chat-roster.repo.spec.ts` (new — `setNickname` merge/no-op behavior), `webE2ee.spec.ts` or equivalent (new/extended — `openDb` retry-after-failure, `getOrCreateIdentity` verify-by-readback, `getIdentityConfidence` branch coverage).
- **Integration tests**: a WS test harness (existing pattern in `chat.gateway.spec.ts` if present, else Nest's testing module + a mock Socket.IO client) covering: (a) two `ClientHello`s for the same device across a simulated `userId` change succeed; (b) `SetNickname` broadcasts `NicknameUpdated` to all room members including sender.
- **Manual verification**: the two end-to-end scenarios listed in Phase 4, run against a local dev stack (`docker-compose.yml` for Redis, `brnr-api` and `brnr-web` dev servers).
- **Regression check**: full existing `brnr-api` and `brnr-web` test suites must stay green — in particular `chats.controller.spec.ts` (if present) for the block endpoint's now-required `deviceId` field, and any snapshot/UI tests touching `ChatHeader`, `MessageBubble`, or `SettingsDrawer`.

## Risks & Mitigations

| Risk | Likelihood | Impact | Score | Mitigation |
|------|------------|--------|-------|------------|
| Dropping the `userId` check from roster-conflict entirely weakens a defense-in-depth boundary that was (incidentally) also catching forged `participantId`/`deviceId` pairs | Low | Medium | L×M | The `deviceId` comparison alone, combined with the WS hello's existing `DeviceRepo.getByUserDevice(userId, dto.deviceId)` verification (line 495-498, unchanged), still requires the claimed `deviceId` to be registered to *some* valid device for the current `userId` — forged pairs are still rejected at that earlier check, before the roster-conflict check is even reached |
| `BlockChatRequestDto` gaining a required field breaks the mobile caller (`brnr-mobile/src/hooks/useChatSession.ts:1208`, confirmed to call this endpoint) if its update is missed | Low | Medium | L×M | Mobile's call site is an explicit Phase 1 task with its own AC (TypeScript compile + manual test), not left implicit |
| Consolidating three Redis keys into one changes EX/TTL edge-case behavior subtly (e.g. `freezeChat`'s remaining-TTL computation) | Medium | Medium | M×M | Phase 2's AC explicitly requires the existing `message-store.service.spec.ts` behavioral suite to pass unmodified (bar one key-name assertion) — that suite already covers freeze/wipe/TTL edge cases end-to-end via the public API, not the internal key scheme |
| Nickname field becomes a covert additional identity/tracking surface if not properly scoped to chat+TTL | Low | High | L×H | Nickname is stored only on the roster entry (already chat+participant scoped, already TTL-bound to `MESSAGE_TTL_SEC`), never on any cross-chat structure; client-side persistence is `sessionStorage` (dies with the tab), never IndexedDB |
| Restarting production servers as the final step causes a brief outage for any in-flight chats | Medium | Low | M×L | Chats are already designed to reconnect (`socket.io` `reconnection: true`, `reconnect` handler in `useChatSession.ts:403-412`); restart during low-traffic window if possible, confirm `pm2 status` healthy post-restart before declaring done |

## Dependencies

- **Internal**: `@brnr/contracts` and `@brnr/crypto` packages (workspace-linked, no version bump needed since these are monorepo-local); existing PM2 + launchd watchdog setup (`scripts/server-setup.sh`, per prior project memory) for the final restart step.
- **External**: Redis (already running per `docker-compose.yml`), no new third-party libraries required for any of the four changes.
- **Blocked by**: nothing — all touched files exist today and were read directly during planning.

## Open Questions

- [ ] Should `NicknameUpdated` re-broadcast trigger a "so-and-so renamed themselves" toast on the peer's side, or should it update silently? Plan assumes silent (matches how `e2eeBundleAvailable` changes propagate today) — flag if product wants otherwise.
- [ ] The push-token-orphaning issue (Non-Goals) is real and adjacent — worth a follow-up ticket, not resolved here.

## Follow-up Work (Out of Scope)

- Fix double-ratchet session-state TTL mismatch (`sessionStorage` vs. IndexedDB durability gap).
- Investigate and fix push-token orphaning across `userId` churn (`device.repo.ts`'s `${userId}:${deviceId}` composite key).
- Consider mobile parity for nickname UI and identity-confidence signal.

# BRNR correctness audit: chat lifecycle, sync, crypto usage, error handling

Scope: brnr-web `hooks/useChatSession.ts`, `lib/{messageMerge,sendQueue,refusal}.ts`, `api/client.ts`, `crypto/e2ee/*`, `pages/ChatPage.tsx`; brnr-api `chat/*` (gateway, lua, seats, prekey/otp repos, block), `messages/*`, `presence/*`, `auth/*`, `devices/*`; brnr-contracts `e2ee/{session,prekeys}.ts`; brnr-e2ee 1.1.0 `withSession`.
Repo HEAD a8a66e8, read-only. The existing web vitest suite passes (236/236). Proof script: `scratchpad/audit/proof/idb-blocked.mjs` (it lives in the scratchpad, not the repo).

Severity: High = loses or stalls messages in a common flow. Medium = loses, wedges or leaks in a plausible flow. Low = edge case or hygiene.

---

## COR-1 · High · Delayed join deadlocks: the joiner's queue never flushes when the creator's bundle has expired

**Where:** `brnr-web/src/hooks/useChatSession.ts:623` (the only bundle request after the hello), `:679-684` (Presence handler, no request), `:807-826` / `:454` (queue and flush never request), `:295` + `crypto/e2ee/index.ts:425` (maintain returns early with no pin, so `needBundle` is never set). Server: `brnr-api/src/chat/prekey-bundle.repo.ts:7-9` (bundle TTL 30 min, waiter TTL 120 s), `chat.gateway.ts:919-924` (a waiter is answered only on publish, and only when OTPs exist).

**Evidence:** The client asks for the peer's bundle on hello, on ParticipantJoined, on a `pending` decrypt, on a `null` encrypt inside `sendOne`, and on maintain `needBundle`. With no pin, `sendMessage` only queues (`canFlush(null)` is false), `flushQueue` returns at `:454` before `sendOne` runs, and `maintain()` returns `{needBundle:false}` when there is no pin. A Presence `online` event updates the UI only. The server remembers a bundle that wasn't found for 120 s (`BUNDLE_WAITER_TTL_SEC`). A creator's bundle lives 30 min and is republished only while their socket is connected (`REPUBLISH_INTERVAL_MS`).

**Scenario:**
1. A creates the chat, shares the link and backgrounds or closes the tab. A's bundle expires 30 min later.
2. B joins 40 min after creation. B's hello → bundle request → `found:false`. The waiter is set for 120 s and relayed to A's sockets (none).
3. B types "hi" → queued ("Sends when they join").
4. A returns 10 min later. A's hello publishes A's bundle. `deliverToWaiter` finds the waiter expired. B receives Presence `online` and does nothing.
5. A sees B in the roster but no messages, so A waits. B's queue waits for a bundle nobody requests. Both sit idle until A types first or B reconnects.

This is the core "share a code, contact joins later" flow.

**Fix (S):**
- Client: call `requestPeerBundle(peer)` on Presence `online` when there is no ok pin or the queue/pendingRef is non-empty. In `runMaintain`, call it when `getPin()` is null and the peer is active.
- Server: on a seated hello, also answer any waiter for this participant whatever the OTP count, or keep waiters until `chatEndsAt`.

**Plan overlap:** none. Phase 3 "Room phase" touches presence UI only.

---

## COR-2 · Medium (high impact, racy) · A message can stay "pending" forever: `sendOne` reads `messagesRef` before React has run the updater

**Where:** `useChatSession.ts:228-239` (`messagesRef` is assigned inside the `setState` updater), `:823-825` (`setMessages` then `await sendOne(cmid)` in the same tick), `:398-399` (`sendOne` reads `messagesRef.current` and returns false when it can't find the message).

**Evidence:** React runs a `setState` updater eagerly only when the fiber has no pending lanes. See `node_modules/react-dom/cjs/react-dom-client.production.js:5680-5689` (`0 === fiber.lanes && (null === alternate || 0 === alternate.lanes)`). Otherwise the updater waits for the next render, so `messagesRef.current` doesn't yet contain the new message.

**Scenario:**
1. While the user's `await getPin()` (an IndexedDB task) is resolving, any other `setState` on the ChatRoom fiber is still unrendered. Examples: a peer TypingStop, a MessageSeen receipt, Presence, an incoming message's `update`, scroll state.
2. The new message is inserted with `pending:true`.
3. `sendOne` can't find it → `false` → `flushQueue()`, which looks only at `queued` messages.
4. Nothing ever sends it. It shows a spinner forever with no Retry (Retry needs `sendFailed`), and `mergeSync` keeps it because it is unsent.

`sendMessage :808-809` also reads a possibly stale `messagesRef` for `some(queued)` and `queueRefusal`.

**Fix (S):** append to `messagesRef.current` synchronously in `sendMessage` before calling `setMessages`, or pass the message to `sendOne` instead of looking it up. As a safety net, any `false` from `sendOne` that leaves a message `pending` should turn it into `queued` or `sendFailed`.

**Plan overlap:** none. This is a hole in the Phase 2 claim "send acked → sendFailed" (P-A8).

---

## COR-3 · Medium · Non-E2EE exceptions are swallowed: pending forever, dropped messages, and a hook that never becomes ready

**Where:**
- `useChatSession.ts:402-403`: `patch({pending:true})` then `await encryptOutgoing`. `encryptOutgoing` rethrows non-`E2eeError`s (`crypto/e2ee/index.ts:365-366`): IndexedDB `InvalidStateError` / `QuotaExceededError`, and the store's plain `Error("version mismatch")` (`store.ts:105`). `withSession` propagates store errors unchanged (`brnr-e2ee/dist/index.js:1388-1440`).
- `:375-380`: `processEnvelope`. If `decryptEnvelope` throws, `applyMessage` never runs, so the envelope is never shown, not even as unreadable. The rejection goes to `void processEnvelope(...)` (unhandled), and nothing retries until a later reconnect's sync.
- `:628-631`: `void hello(...)`. A throw from `markSeatClaimed` / `getSeat` (`:595-596`) or `forgetChat` (`:585`) after the ack leaves `readyRef` false with the socket connected. `wake` (`:733`) and `retryConnection` (`:976`) both no-op because `socket.connected`, and `revive` is never scheduled. The UI stays "connecting" until a reload.
- `:622`, `:624`, `:644-645`, `:825-826`: `void publishPrekeys()` / `flushQueue()` / `runMaintain()` drop rejections. `flushQueue` relies on `try/finally`, so after a throw in `sendOne` the message stays pending (as above).
- `:282-285`, `:416-419`: `.catch(() => null)` turns every emit error into "no ack". That is fine for sends, but see COR-4 for control messages.

**Scenario:** while a send is in flight, `forgetChat`/`closeCtx` (wipe, block, sweep) closes the DB → `InvalidStateError` → the bubble spins forever. An incoming message whose decrypt hits a transient IDB error vanishes until the next reconnect.

**Fix (S/M):**
- Wrap `sendOne` in `try/catch` and on a throw `patch({pending:false, sendFailed:true})`.
- In `processEnvelope`, catch, put the envelope in `pendingRef` and show it with `plaintext:null` so it gets retried.
- Wrap the post-ack part of `hello` in `try/catch`, then `socket.disconnect()` + `revive()` + status `error`.

**Plan overlap:** none (Phase 5 "Connectivity" is copy and banner only).

---

## COR-4 · Medium · The session-recovery control message is dropped silently on any send failure, so recovery stalls

**Where:** `useChatSession.ts:291-304` (`runMaintain`), `:277-289` (`sendHidden` returns void when not ready, on timeout, or on any refusal including RATE_LIMITED). `brnr-contracts/src/e2ee/session.ts:338-347` (the re-initiation and the recovery attempt (`d.tracker`) are persisted before the control is returned).

**Evidence:** `maintain()` commits a new session and records the recovery attempt in the tracker. The only thing that carries the new handshake to the peer before our next text is the control message. `sendHidden` re-checks `readyRef`/`connected` after the IndexedDB work and returns without sending. No one keeps the body.

**Scenario:**
1. The peer's messages hit `E2EE_HANDSHAKE_REQUIRED` → recovery signal → `runMaintain` re-initiates.
2. The socket drops, or the server rate-limits, before `sendHidden` runs → the control is lost.
3. The tracker has already recorded the attempt, so `recoveryDecision` isn't `due` again until its backoff.
4. Every message the peer sends meanwhile is unreadable on our side ("Can't read this yet").

**Fix (S):** keep the unsent control body in a ref and resend it after the next hello ack (a duplicate is harmless: `E2EE_DUPLICATE_MESSAGE`, no recovery). Treat any non-ok ack as "retry later".

**Plan overlap:** none.

---

## COR-5 · Medium · `forgetChat` reports success while the chat's database (identity, sessions, pin) still exists: proven

**Where:** `crypto/e2ee/index.ts:227-232` (`deleteDb` resolves on `onblocked` and `onerror`), `store.ts:49-59` and `index.ts:88-98` (no `onversionchange` handler on any connection), `index.ts:74,192-202` (the module-level `ctxs` keeps every visited chat's DB open for the tab's lifetime; it is closed only by this tab's own `forgetChat`).

**Proof:** `scratchpad/audit/proof/idb-blocked.mjs` (fake-indexeddb, same `deleteDb`/open code) prints:
```
deleteDb resolved, request readyState: pending | DB still listed: true
identity still readable after forgetChat resolved: {"secret":"identity"}
```

**Scenario:**
1. Tab A has chat X open. Tab B takes over with "Use it here". A stops as `moved`, but A's `ctxs` still holds X's DB connection.
2. B wipes X → `forgetChat` → `deleteDatabase` is blocked by A → it resolves anyway → the seat record is deleted → B reports wiped.
3. X's keys stay on disk while A is open. The same happens with the boot sweep in a new tab while an old tab has the chat cached, and with block or leave.
4. If anything in a tab calls `ctx(X)` after the delete (an in-flight decrypt or maintain), `indexedDB.open` recreates an empty `brnr-e2ee-v2:<code>` DB. Its name carries the chat code, and nothing ever sweeps it because the seat is gone.

**Fix (S):**
- Set `db.onversionchange = () => { db.close(); ctxs.delete(chatId) }` in `openE2eeDb` and `seats()`.
- Make `deleteDb` wait for `onsuccess` (with a timeout), and reject or retry on error.
- Delete the seat record only after the DB is really gone.
- In `load()`, open with no upgrade path (or check `objectStoreNames`) so it can't recreate a deleted DB.

**Plan overlap:** Phase 8 D17 AC ("IndexedDB has 0 keys for that chat") would fail in a multi-tab run.

---

## COR-6 · Medium · Routine bundle requests drain the peer's OTP pool; the owner never tops it up; then waiters starve

**Where:**
- `useChatSession.ts:623` (a bundle request on every hello), `:676` (on ParticipantJoined), `:335` (on `pending`).
- `chat.gateway.ts:1030` (every response pops an OTP, even when the requester already has a session).
- `brnr-contracts/src/e2ee/prekeys.ts:91-94` (the top-up counts locally "uploaded in the last 24 h" OTPs and ignores server pops).
- `chat.gateway.ts:923-924` (a bundle publish answers a waiter only if `otpRepo.count > 0`).

**Evidence:** Each reconnect pops one of the peer's 20 OTPs (the 15 s client throttle is per mount). Local `live` stays at 20 until the peer actually accepts a handshake that used one, so `refreshPrekeys` returns `unpublishedOtps: []` for 24 h. After about 20 reconnects (a phone backgrounding often):
- every later initiation (recovery, refresh) is 3-DH (`e2eeOpkMissingTotal` climbs);
- `onPrekeyBundlePublish` stops answering waiters, and since `p.otps` is null, `onOneTimePrekeysPublish` never runs, so a waiter is never answered. That makes COR-1 worse.

**Fix (M):**
- Pop an OTP only when the requester says it needs one to initiate (e.g. `wantOtp` in the request: the client knows it has no session), or don't request on hello when a session and pin already exist.
- Answer waiters on publish whatever the OTP count.
- Have the server tell the target to top up when its pool is below `OTP_WATERMARK` (e.g. relay a request carrying `remainingOtpCount`), and make the client top up on that signal.

**Plan overlap:** none (security reviewers may also flag the 3-DH downgrade).

---

## COR-7 · Medium · An ack timeout is treated as "not delivered": Retry duplicates, and Delete resurrects

**Where:** `useChatSession.ts:416-426` (a 10 s timeout → `sendFailed`), `:833-847` (Retry re-encrypts and re-sends), `:867-878` (Delete of an unsent message only drops it locally), `:428` (a late success caches the plaintext). Server: `chat.gateway.ts:691-709` / `message-store.service.ts:105-141` (no idempotency on `clientMessageId`).

**Scenario:**
- (a) Server or Redis is slow and the ack arrives after 10 s. The message is stored and the peer sees it; the sender shows "Not sent". Tapping Retry stores a second copy (new messageId, same clientMessageId), so the peer sees it twice.
- (b) The user deletes a "pending" message while `sendOne` is in flight. The send completes and the peer has it. The sender's patch no-ops, but on the next resync the sync brings it back: `mergeSync` finds no unsent twin, and the plaintext comes from `plaintextRef` (`:428`).
- (c) The user deletes a timed-out "Not sent" message the server did store. After a reconnect it reappears as an unreadable own bubble, and the peer still has it.

**Fix (M):** make `PUT_MESSAGE` idempotent on `(chatId, senderDeviceId, clientMessageId)`, returning the stored envelope, and make Retry reuse the same `clientMessageId` (it already does). For (b), let Delete of a `pending` message mark it "delete after ack": when the ack lands, emit `DeleteMessage`.

**Plan overlap:** none.

---

## COR-8 · Low/Medium · Ended chats keep identity, sessions, pin and seat on disk until a later boot after `chatEndsAt`

**Where:**
- `useChatSession.ts:693-698` (the `Ended` handler: no `forgetChat`), `:774-782` (the `chatEndsAt` timer: `stop` only, and `messages` aren't even cleared), `:583-586` (a rejoin refusal keeps data on purpose).
- `crypto/e2ee/index.ts:259-261` (the sweep runs only at boot: `App.tsx:49`, with errors swallowed by `.catch(() => undefined)`).
- `index.ts:9` claims "Everything for a chat is deleted when it ends".
- sessionStorage `brnr.web.hidden.<code>` and `brnr.web.chat` aren't cleared either.

**Scenario:**
1. The contact wipes ("for both of you"). This browser shows the wiped screen but keeps that chat's keys and a DB named after the chat code.
2. A PWA left open never sweeps.
3. Phase 8's Return list ("from local seats") will list chats the contact already wiped, blocked or left until a boot after `chatEndsAt`.

The local sweep also compares `chatEndsAt` against the local clock without the server skew (`index.ts:260`), so a clock running fast sweeps a live chat early.

**Fix (S):** on `Ended` (any reason) and on the `chatEndsAt` timer, call `forgetChat`. The TOFU argument in `refusal.ts:34-38` covers the hello refusal path (a server lying "ended" to reset trust). After an authenticated live `Ended` the seat can't continue anyway, so deleting is safe. Also run the sweep on an interval and on `visibilitychange`, and keep a skew estimate.

**Plan overlap:** Phase 8 D17 (Return list and the "0 keys" AC), Phase 4 wipe ("peer sees… 0 messages").

---

## COR-9 · Low · A view-once burn while offline is silently dropped; the message comes back after reconnect

**Where:** `useChatSession.ts:1013-1020` (`emitReady` returns false while not ready, but the local filter still runs), `:615-617` (`mergeSync` restores it with cached plaintext via `plaintextOf`).

**Scenario:** the recipient opens a view-once message on a flaky connection. The 2 s timer fires while disconnected → the burn is never sent → the bubble vanishes. On reconnect the sync still lists it, the plaintext comes from `plaintextRef`, and it shows and burns a second time. If the tab reloads first, it is unreadable but still on the server, and the sender never sees "Opened".

**Fix (S):** keep a `burnPending` set and emit it after the next hello ack. Filter those ids out of `mergeSync` until the server confirms.

**Plan overlap:** Phase 7 burn moment (visual only).

---

## COR-10 · Low · Hidden ids live in per-tab sessionStorage, so a takeover tab shows reactions and control messages as ghost bubbles

**Where:** `useChatSession.ts:113-129`, `:483`, `:604`, `:286`, `:350`; `messageMerge.ts:52`.

**Scenario:** "Use it here" in a new tab, or any new tab after a close, starts with empty hidden ids. The sync then contains:
- every past reaction and session-refresh control from the peer: re-decrypt fails (keys already consumed) → `unreadable` bubbles interleaved with real ones (`splitUnreadable` collapses only leading ones);
- our own reactions: own messages with no cached text → unreadable own bubbles.

Reactions also vanish after any reload, because the map is in-memory only. A sent reaction whose ack timed out is never hidden, even in the same tab.

**Fix (M):** mark control and reaction envelopes server-visibly (e.g. a `kind:"meta"` envelope flag the server stores and the sync skips for non-live replay). Or keep hidden ids in the chat's IndexedDB (they are per chat and deleted with it).

**Plan overlap:** Phase 5 message log semantics (adjacent).

---

## COR-11 · Low · Wedged and lying local seat state

**Where:**
- (a) `crypto/e2ee/index.ts:182-188` + `useChatSession.ts:725-727`. A seat whose DB is gone throws `NO_CHAT_IDENTITY` → status `error` with a "Try again" that no-ops (`retryConnection` needs `socketRef`). StartPage then sends this browser "straight in" again (`StartPage.tsx:216`). Reachable through COR-5, or a tab closing between `deleteDb` and the seat delete in `forgetChat` (`index.ts:236-238`).
- (b) `index.ts:101-104`: `seatTx` resolves on request success, not on transaction commit. A commit-time abort (quota) after `createChat` → `saveSeat` loses the seat secret after the UI has moved on; the next hello is `not_seated` for the creator's own chat.
- (c) `index.ts:174-180` vs `:245-247`: `markSeatClaimed` and `closeSeat` are separate read-modify-write transactions. A `closeSeat` racing a post-ack `markSeatClaimed` can write back the old secret with `closed` unset.
- (d) `useChatSession.ts:465-471`: `endForIdentityChange` doesn't go through `stop()`, so the Web Lock is never released and another tab shows "open in another tab" instead of the identity refusal.

**Fix (S):**
- Map `NO_CHAT_IDENTITY` to a `not_seated` refusal and delete the stray seat.
- Resolve `seatTx` on `tx.oncomplete`.
- Do the seat updates in one readwrite transaction (get + put).
- Route `endForIdentityChange` through `stopRef`.

**Plan overlap:** Phase 4 D9 (identity refusal page).

---

## COR-12 · Low · A reaction shows as sent when it wasn't, and still consumes a ratchet step

**Where:** `useChatSession.ts:849-864`. `encryptOutgoing` runs before the ready check. `sendHidden` returns void whether or not it sent. The local reaction is added either way.

**Fix (S):** have `sendHidden` return the ack, check `readyRef` before encrypting, and only add the reaction (or show it as failed) on ack ok.

**Plan overlap:** none.

---

## COR-13 · Low · Server handlers without error handling, and grace lost on restart

**Where:**
- `chat.gateway.ts:855-884` (`onLeave`) and `:781-814` (`onMessageBurn`): no `try/catch`. A Redis error leaves no ack, so the client waits the full 8 s and the failure isn't logged as a domain error.
- `chat.gateway.ts:224-242` + `presence.registry.ts:8-11`: a process restart while a session chat's sockets were all connected records no `absentSince`. If both clients stay gone, the chat lives to `chatEndsAt` (24 h), not grace (10 min). This is the known single-process ponytail ceiling, and it is not covered by `sweepGrace`.

**Fix (S):** wrap both handlers like `onPanicWipe`. On boot, mark absent every open session chat that has no sockets (or scan records with no presence).

**Plan overlap:** none.

---

## Claimed fixed, but with holes

- **P-A8 "sends have no ack → silent loss" (Phase 2 ✓):** COR-2 and COR-3 still leave sends stuck in `pending` with no ack timeout path, and COR-4 loses control sends silently.
- **D17 / "Everything for a chat is deleted when it ends" (`index.ts:9`, Phase 2 ✓ for `forgetChat`/sweep):** COR-5 (a blocked delete reports success) and COR-8 (ended chats aren't forgotten; the sweep runs only at boot).
- **"Bundles only for active seats … prekey/OTP fixes" (Phase 2):** COR-6 (OTP drain, waiter starvation).

## Checked and not a defect (to save re-work)

- **Race between a pending decrypt and `retryPending`:** IndexedDB serialises the readonly pin read before the readwrite pin write, and `pendingRef.set` runs in that read's microtasks, so nothing is missed.
- **A claim hello whose ack was lost:** `CLAIM_SEAT` returns `REJOIN` for an existing participant with a matching secret, whatever the intent (`lua.ts:29-35`), so a retry can't be refused and forgotten.
- **Sync vs live-event gap:** the server joins the room before reading the sync (`chat.gateway.ts:567` then `:612`), and the client buffers pre-ack events (`earlyRef`), so there is no gap. Duplicates are absorbed by `plaintextRef` and hidden ids.
- **Socket.IO buffered emits:** a timed-out `emitWithAck` is removed from `sendBuffer`, and anything flushed before the hello gets `NOT_READY` → `sendFailed`.
- **Ratchet persistence:** `putSession` commits the session, tracker, OTP deletions and replay records in one transaction with a version check, and `withSession` serialises through `navigator.locks` across tabs.
- **Sync after a reload re-decrypting consumed messages:** these fail as duplicates with `recovery:false`, so there is no recovery storm (`session.ts:196-208`).
- **StrictMode double effect:** cleanup sets `cancelled` before the first async step resolves. A lock acquired late is released at `:507`.

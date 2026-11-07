# BRNR correctness re-audit: chat lifecycle, sync, crypto usage, error handling

Scope: brnr-web `chat/{state,session,useChatSession}.ts`, `lib/{messageMerge,sendQueue,refusal,returnList,quickExit,openChat}.ts`, `api/client.ts`, `crypto/e2ee/{index,store}.ts`, `hooks/useConnectivity.ts`, `pages/{ChatPage,StartPage,ChatRefusal}.tsx`, `App.tsx` (sweep); brnr-api `chat/*` (gateway, lua, seats, prekey/OTP repos, block), `messages/*`, `presence/*`, `auth/auth.service.ts`, `devices/repos/device.repo.ts`; brnr-contracts `e2ee/{session,prekeys}.ts`; socket.io-client 4.8.4 ack and buffer behaviour.
Repo: main @ e14a4c3, read-only.

Proofs:
- Playwright against the local stack (web :4175, API :3200, test grace 5 s): `scratchpad/audit-z/repro.cjs` (`endedStaysListed`, `sessionGraceListed`, `takeoverDropsQueue`).
- vitest: three tests on the `session.test.ts` harness (fake socket, mocked adapter), run as `src/chat/zaudit.test.ts` (3/3: the assertions encode the bug), then deleted from the repo. Notes in `scratchpad/audit-z/zaudit-proofs.README`.

Severity: High = loses or stalls messages in a common flow. Medium = loses, wedges or leaks in a plausible flow. Low = edge case or hygiene.

Overall: the Phase S rewrite closed the 2026-11-06 message-path holes. Sends, resends with cmid dedupe, the bundle waiter, recovery controls, burns and held deletes all hold up under reconnects. I found no High. What's left sits at the edges: chat state that outlives the chat, tab handover, timers against the wall clock, and two error codes that mean something else.

---

## ZCOR-1 · Medium · A chat that ended while this browser was away stays in "Your open chats" until its 24 h end

**Where:** `brnr-web/src/chat/session.ts:583-587` (a final hello refusal on a rejoin keeps the seat untouched), `lib/refusal.ts:39-41` (`refusalForgetsChat` is true only for `intent === "claim"`), `lib/returnList.ts:12` (`isOpen` = claimed, not closed, not forgotten, before `chatEndsAt`), `pages/StartPage.tsx:45-46`.

**Evidence:** after `CHAT_ENDED` on a rejoin, the seat stays `{claimed:true, closed:false, forgotten:false}` with its secret, and the key database stays. That is deliberate: TOFU, so a server can't reset trust by saying "ended". But the Return list reads only those flags, so it keeps offering the chat. Repro output (`repro.cjs`):
```
endedStaysListed:   p2 sees: Your contact wiped this chat
                    after wipe, 'Your open chats' rows on Start: 1
                    seats in IndexedDB: [{"claimed":true,"closed":false,"forgotten":false,"secret":"set"}]
                    tapped the row: refusal again; rows on Start now: 1
sessionGraceListed: rows after the session chat ended by grace: 1
                    tap shows: This chat burned.
```

**Scenario (common):**
1. Two people use an "Until you both leave" chat, and both close their tabs.
2. Grace ends the chat (`absent`).
3. Either of them opens BRNR later. Start lists the chat ("Go back to the chat opened at …").
4. Tapping it shows "This chat burned." Back on Start, the row is still there, and it stays until `chatEndsAt` (up to 24 h).

The same happens when the contact wipes, blocks or leaves while this browser is offline or closed.

**Fix (S):** on a final refusal for a rejoin (`ended`, `not_found`, `not_seated`), write a seat flag like `ended: true`. Keep the pin and keys (TOFU), drop the secret, and have `openSeats` and `handleJoin`'s "own seat: straight in" skip it. The sweep then deletes everything at `chatEndsAt` as it does today.

---

## ZCOR-2 · Medium · "Use it here" silently drops the other tab's queued and in-flight messages

**Where:** `session.ts:396-398` (lock `onLost` → `stop({kind:"moved"})`), `:513` (`SeatMoved` → the same), `:336-362` (`stop` keeps `messages` in memory only), `state.ts:267-274`, `pages/ChatRefusal.tsx:33` ("Moved to another tab.", no word about unsent messages), `chat/useChatSession.ts:16` + `session.ts:301-329` (the new tab starts empty). The Back button (`ChatPage.tsx` `handleBack`) and tab close (`useChatSession.ts:19-27`) both warn about the queue. Takeover doesn't.

**Evidence:** repro output (`takeoverDropsQueue`):
```
tab1 shows 'Moved to another tab.'; mentions unsent: false
tab2 shows queued texts: 0
joiner received queued texts: 0
```
vitest: a queued message, then `SeatMoved` → `refusal: moved`, and 0 `SendMessage` ever.

**Scenario:**
1. The creator writes two messages while waiting. They queue ("Sends when they join").
2. In a new tab they open BRNR, tap the chat in "Your open chats", get "This chat is open in another tab." and tap "Use it here".
3. Tab 1 says "Moved to another tab." Tab 2 starts with an empty log. The contact joins and receives nothing, and nobody was told.

A message that was in flight in tab 1 may or may not have landed. If it landed, tab 2 shows it as an unreadable own bubble.

**Fix:** S: tab 1 counts its unsent messages on `moved` and says so ("2 messages written here weren't sent"). The takeover button in tab 2 says the same before it steals: tab 2 can ask through a `BroadcastChannel`. M: hand the queue over through that channel (same origin, in memory, so no plaintext at rest) and requeue it in tab 2 after its hello.

---

## ZCOR-3 · Medium · The message-expiry timer can fire once, remove nothing and never re-arm, so a burned message stays on screen

**Where:** `session.ts:235-241` (`dispatch` returns before `scheduleExpiry` when the state didn't change), `:686-695` (`scheduleExpiry`: one timer at `min(expiresAt) − skew − Date.now()`), `state.ts:201-204` (`expire` returns the same state when nothing is past `serverNow`). Nothing at render time hides expired messages (`MessageList.tsx` only computes the burn step).

**Evidence:** `setTimeout` runs on the monotonic clock, while the check uses `Date.now()`, the wall clock. If the wall clock is even 1 ms behind when the timer fires, `expire` keeps everything and returns `s`. `dispatch` then returns early, so no timer is armed again. vitest (fake timers): a message expiring in 5 s, the system time set back 2 ms, then +5 s → still on screen, and +1 h → still on screen.

**Scenario:** a 1 h or 4 h chat that goes quiet. NTP slewing (macOS slews the wall clock; Chrome's timers use `mach_absolute_time`) or a clock correction leaves `Date.now()` a few ms to minutes behind by the time the timer fires. The last messages stay readable on screen after the server burned them. They only go when some other message change re-arms the timer. In a quiet chat, that may be never, until the chat's own end. The visible burn glyph sits at step 3 meanwhile.

**Fix (S):** in the timer callback, re-arm after dispatching, whether or not anything changed (`dispatch(...); this.scheduleExpiry()`). Or keep an upper bound: re-arm at `max(due, 1 s)`. A render-time filter on `expiresAt <= serverNow` would also close it for the UI.

---

## ZCOR-4 · Low · Deleting an in-flight message: the follow-up delete is fire-and-forget, and a lost one brings the message back with its text

**Where:** `session.ts:945-948` (the ack lands: the plaintext is cached under the server id, then `DeleteMessage` is emitted with a no-op ack and `deleteOnAck` is cleared), `:660-661` (the same for deletes found in a sync, then `deleteOnAck.clear()`). Compare `:1116-1123`: held deletes go through `this.deletes` and are persisted and retried until settled.

**Evidence:** vitest: send "oops", delete it while in flight, the ack lands, and `DeleteMessage` answers `NOT_READY`. A reconnect then emits no second delete, and the log shows `[["srv-oops","oops"]]`.

**Scenario:** the socket drops right after the ack. Socket.IO buffers the delete emit, flushes it before the hello on reconnect, and the server answers `NOT_READY`. A `RATE_LIMITED`/`INTERNAL` answer does the same. The message stays on the server for the contact, and on the next resync it reappears on the sender's screen with its text (`plaintextOf`).

**Fix (S):** route both paths through `deletes` + `hide(messageId)` + `sendDelete`, like a held delete past its window. Don't cache the plaintext for a cmid in `deleteOnAck`.

---

## ZCOR-5 · Low · A chat at its 500-message cap answers every send with "You're sending too fast", until messages expire

**Where:** `brnr-api/src/chat/lua.ts:104` (`ZCARD ≥ 500 → -1`), `messages/message-store.service.ts:164` (`-1` → `ChatClosedError('RATE_LIMITED')`), `session.ts:937-941` → `ChatPage.tsx:236` ("You're sending too fast. Wait a moment, then try again.").

**Evidence:** every stored envelope counts toward the cap, including reactions and session-refresh controls. Nobody sees those, so the count is higher than the visible log. On 24 h and session chats nothing expires before the chat ends.

**Scenario:** a busy day-long chat reaches 500 envelopes. Every later send is Not sent with "too fast". Retry gives the same answer, and the queue stops at its first message. Nothing tells either person the chat is full.

**Fix (S):** give it its own code (`CHAT_FULL` on the send ack) and its own copy ("This chat is full. Delete some messages or start a new chat."). Optionally, leave reactions and controls out of the cap, or give them their own smaller one.

---

## ZCOR-6 · Low · More than 200 messages while away: the older ones are skipped with no trace

**Where:** `message-store.service.ts:17,271` (`messages: live.slice(-200)`, while `ids` lists all ≤ 500), `lib/messageMerge.ts:44` (new messages come only from `sync.messages`).

**Scenario:** the contact sends 201 or more envelopes (reactions count) while this tab is closed or offline. On return, the oldest ones are never shown, decrypted or marked as missing. The ratchet skips their keys. They aren't collapsed into the "earlier messages" row either, because they were never added.

**Fix (S):** when `ids.length > messages.length` and some ids aren't known locally, add one "N earlier messages couldn't be loaded" row. Or page the sync (`afterId`) until the client has every id it doesn't know.

---

## ZCOR-7 · Low · The sweep judges `chatEndsAt` on the seat's stored skew, so a clock corrected since the last hello can delete a live chat early, and the open tab then loops reconnecting

**Where:** `crypto/e2ee/index.ts:323-334` (`ended = chatEndsAt <= now + seat.skewMs …`), `App.tsx:122-125` (sweep at boot, every 5 min and on every return to the tab, in every tab, including the one with the chat open), `index.ts:200-211` (`skewMs` is rewritten only at a hello). Then `session.ts:539-549`: once the database is gone, `helloBundle` throws `NO_CHAT_IDENTITY` inside the token `try`, which disconnects and revives every 5 s forever. Only `boot` maps that error to `not_seated` (`:376-381`).

**Scenario:**
1. A phone's clock is 2 h slow, so the seat stores `skewMs ≈ +2 h`.
2. The OS corrects the clock, for example on network return after a dead battery. No hello has run since.
3. The user returns to the tab. The visibility sweep sees `now + 2 h ≥ chatEndsAt` in the chat's last 2 hours and forgets a live chat: secret, keys, pin.
4. The open tab's sends become Not sent and its reconnects fail every 5 s with a "can't reach" status, although the server and chat are fine.

**Fix (S):** have the sweep skip any chat whose seat lock is held (`navigator.locks.query()`), and use the session's fresh skew there. Map `NO_CHAT_IDENTITY` in `hello` the same way `bootFailed` does.

---

## ZCOR-8 · Low · A send buffered by a ping-expired transport comes back `NOT_READY` and shows "Not sent" instead of resending

**Where:** socket.io-client 4.8.4 `socket.js` `emit()`: when `_hasPingExpired()`, the packet goes to `sendBuffer`, its ack survives `_clearAcks()`, and `onconnect()` sends it before our `connect` handler's hello. Server `chat.gateway.ts:384-393` (`seated` → `NOT_READY`). Client `session.ts:937-938`: any `!ack.ok` → `sendFailed`.

**Scenario:** a tab resumes from a suspended state. If anything emits before the engine's own ping-timeout timer fires (an interval tick's control resend, a send right after wake), the send is sent again before the hello, refused `NOT_READY`, and shows Not sent with Retry. A reconnect would have resent it with the same cmid. `sendDelete` and `sendBurn` already treat `NOT_READY` as "retry after the hello". `sendOne` and `sendHidden` don't. The 2026-11-06 audit listed this path as harmless. It isn't silent loss, but it misses the COR-7 promise ("stays Sending…, resent").

**Fix (S):** in `sendOne`, treat `NOT_READY` like a lost ack: leave it pending and let the hello's `inFlight` requeue it. Or create the sockets with `{ ackTimeout, retries: 0 }` and drop buffered packets on disconnect (`socket.sendBuffer = []` in the disconnect handler).

---

## Status of 2026-11-06 findings

- **COR-1** (delayed join deadlock): fixed. Bundle asked on hello, Presence online and the tick when unpinned or something waits (`session.ts:714-726`). Waiters last until `chatEndsAt` and any publish answers them (`chat.gateway.ts:1051-1056,973`).
- **COR-2** (pending forever from a stale ref): fixed. `sendOne` reads the session's own state (`session.ts:894`).
- **COR-3** (swallowed non-E2EE throws): fixed. Encrypt throw → Not sent (`:904-910`). Decrypt throw → `retrying` row, retried (`:847-853`). Post-ack throw → disconnect + revive (`:597-607`). Residual: ZCOR-7's `NO_CHAT_IDENTITY` after boot.
- **COR-4** (recovery control dropped): fixed. Controls kept with their cmid until acked, resent after hello and on the tick (`:752-777`).
- **COR-5** (forget resolves while blocked): fixed. `versionchange` closes every connection, the delete waits (2 s, then `FORGET_BLOCKED`), seats are marked `forgotten` first, reads use `create:false` (`index.ts:273-301`, `store.ts:46-70`).
- **COR-6** (OTP drain): fixed. `HelloOk.otpCount` and the watermark relay feed `refreshPrekeys`, and pinned chats don't fetch. Residual, minor: a queued message on reconnect or tick still fetches, popping one OTP each time (`:718-719`), and the relay refills.
- **COR-7** (ack timeout → duplicate, delete resurrects): fixed by cmid dedupe and requeue-after-sync. Residual: ZCOR-4 (the follow-up delete) and ZCOR-8 (`NOT_READY`).
- **COR-8** (ended chats kept on disk): fixed for live `Ended` and the `chatEndsAt` timer, plus a periodic sweep on stored skew. By design, a rejoin refusal still keeps data until `chatEndsAt` (TOFU). Its visible effect is ZCOR-1. The sweep's skew is ZCOR-7.
- **COR-9** (offline burn dropped): fixed. Burns are persisted at the tap, sent after the hello, and filtered from sync (`:651,669,1295-1333`).
- **COR-10** (hidden ids per tab): fixed. They live in the chat's IndexedDB (`index.ts:343-352`), capped at the newest 1000.
- **COR-11** (wedged seat state): fixed (a–d). `NO_CHAT_IDENTITY` → `not_seated` at boot, `seatTx` resolves on commit, `updateSeat` is one transaction, and the identity end goes through `stop()`.
- **COR-12** (reaction shown when not sent): fixed. Optimistic with rollback, and no reaction while not ready (`:1056-1067`).
- **COR-13** (server handlers without try/catch, grace lost on restart): fixed. `onLeave`/`onMessageBurn` ack `INTERNAL`, and the boot pass marks orphaned session chats absent (`chat.gateway.ts:328-342`).

## Checked and not a defect (to save re-work)

- **Ack rejection on disconnect:** socket.io-client 4.8.4 rejects pending timeout acks in `_clearAcks()` right after the `disconnect` event. A stale `sendOne` therefore sees `socket.connected === false` and never forces a second reconnect of the new connection (`session.ts:934`).
- **Resend dedupe across reconnects:** `PUT_MESSAGE` checks `sent[sender:cmid]` after the open check and before the cap. A resend returns the first copy and isn't re-broadcast. `remove()` deletes the field with the message, so the hash stays bounded.
- **Concurrent sends:** both `getPin` reads resolve in order, encrypts serialise on the `brnr-e2ee:<chat>` Web Lock, and one Redis connection keeps the server order. An out-of-order ack is absorbed by skipped keys.
- **Bundle publish vs request race:** if A's request misses B's bundle and B's publish misses A's waiter, the `askToPublish` relay makes B publish again, and that publish answers the waiter. A waiter answered while the requester is offline is lost, but the requester asks again on its next hello whenever it has no pin.
- **Token refresh:** `accessExpiresAt` is relative (`Date.now() + expiresIn`), so clock skew can't expire tokens early. A lost refresh response trips reuse detection → 401 → a new burner → the device registers again under it (devices are keyed `user:device`, `device.repo.ts`).
- **Redis restart (now non-persistent):** live sockets keep `client.data`, the first send gets `CHAT_ENDED` → a fresh hello → `DEVICE_NOT_REGISTERED` → re-register → `CHAT_NOT_FOUND`. Expected for a 24 h product. The Return list effect is ZCOR-1.
- **API restart:** the boot pass stamps absence before any hello. A hello that lands meanwhile is undone by the `chatSocketCount` re-check (`chat.gateway.ts:333-335`).
- **Identity change mid-flush:** `endForIdentityChange` sets `stopped` first. A concurrent `sendOne` gets `null` from `encryptOutgoing` (blocked pin) and requeues, so nothing goes to the new keys.
- **Held delete at dispose/pagehide:** `sendDelete` emits synchronously before `dispose()` disconnects, and the persisted `deletes` entry resends it if the ack is lost. The resend gets `FORBIDDEN`, which counts as settled.
- **Takeover persist race (narrow):** tab A's `persistLocal` on `moved` races tab B's `loadLocal`. In practice A's write wins, because B first opens the database and reads the identity. Not proven loss.

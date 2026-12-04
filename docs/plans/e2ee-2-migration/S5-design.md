# S5 design: the 2.0 bump

This note is for the S5 builder and reviewer. The library's SPEC (v2.0.0) is normative; this note fixes BRNR's side. Section numbers are the 2.0 SPEC's.

## Roles and flow

- **Creator** (seat 1) is the responder and **joiner** (seat 2) the initiator, with `conversationId = chatId` and `prekeyId = 1` (identity is per chat, D3).
- **Create:**
  1. `POST /v1/chats {chatTtl, deviceId, boxPk, seatSecretHash}` returns the code.
  2. `saveSeat` stores the identity, then `generatePrekey({conversationId: code, prekeyId: 1})` and `putPrekey`, before the link exists.
  3. The chat page says hello, then publishes the bundle with `emitWithAck`.
  4. The waiting card shows the link only after `{ok: true}`. Until then it says "Preparing your link…".
- **Link:** `creatorInvite(chatId)` rebuilds `{bundle, invite}` from the stored prekey (`buildBundle` + `createInvite`) and memoises it per tab. When there's no prekey and no session, the screen shows session lost.
- **Join:**
  1. JoinPage reads `#code.ttl.commitment.psk` and keeps it in the URL until the tap.
  2. `POST /v1/chats/availability {code}` returns `{status, bundle?}`.
  3. Join shows only when `status === "available"` and `e2ee.verifyBundle({conversationId: code, bundle, commitment})` is true. Otherwise it shows "Not ready yet. Try again in a moment." (no bundle, or slow) or "This link doesn't match this chat." (verify false). Neither path claims.
  4. On tap, `ensureSeat(code, {invite, bundle})` stores `pending = {commitment, psk, bundle}` in the chat database's kv, then the page replaces the URL with `/c` and opens the chat.
- **Found:** after hello (seat claimed), the joiner sends `CONTROL_CONNECT` through `sendText(..., found)`. In there, `initiateSession({conversationId, self, peerBundle: pending.bundle, commitment, psk})` runs inside `withSession`, encrypts the connect, and the state persists before the send. Then `deletePending` runs. If the tab crashes before that, the next load sees a session and a pending invite and deletes the invite.
- **Accept:** the creator gets a message while it has no state. `receiveMessage` preloads `getPrekey(handshake.prekeyId)` and calls `acceptSession` + `decrypt`, and `withSession` persists the state and deletes the prekey in one transaction. The result carries `accepted: true`. The creator then queues `CONTROL_CONNECT` (§8 consumer rule) and flushes the messages it queued while waiting.
- **At-least-once:** both connect controls go through the existing `controls` queue and are resent on every hello until acked. Each resend is a fresh `encrypt`; a pending initiator attaches the founding again by itself. Duplicates drop on the other side (`E2EE_DUPLICATE_MESSAGE`, or the same founding on a responder that has accepted is decrypted normally).
- **Peer:** the expected sender is the envelope's server-attested `senderDeviceId`. The expected AD is `{conversationId: chatId, senderDeviceId, recipientDeviceId: self.deviceId}`. `withSession` refuses a state whose `peerDeviceId` changes.

## Deletions (in this slice, because 2.0 removes them)

- **TOFU:** pins, `nextChatPin`, `ChatPin`, `PinnedPeer`, `observePeerBundle`, `closeSeat`, the `identity` refusal, `PEER_BLOCKED` and `BUNDLE_MAX_AGE_MS`.
- **Bundle fetch over the socket:** `PrekeyBundleRequest`/`PrekeyBundleResponse`, the waiter keys, `markWaiting`/`takeWaiting`, `askToPublish` and `deliverToWaiter`. The joiner already holds the verified bundle from the availability check, so this whole path has no user. The plan said to keep the bundle fetch; this note overrides it.
- **1.x store pieces:** the `getOtp`/`deleteOtp` stubs, the `spks`/`replay` stores, `hasAcceptedHandshake`, `currentSpk`, `PrekeyStore` and `generateSignedPrekey`.
- **`ws/chat.types` and `reports.dto` types:** `DeviceBundleV2`, `MessageV2` and `ReportDisclosureV1`.

## Contracts (`brnr-contracts/src/e2ee/`)

- `session.ts`: `brnrAd(conv, sender, recipient)` and `CONTROL_CONNECT = '{"_brnrControl":"connect"}'`.
- `sendText(ctx, conv, peerDeviceId | null, text, found?: {bundle, commitment, psk})` returns `MessageV3 | null`. It returns null when there's no state and no `found`.
- `receiveMessage(ctx, conv, senderDeviceId, message)` returns `{ok:true, text, control, messageKey, accepted} | {ok:false, code}`.
- `sessionSafetyNumber(ctx, conv)` returns `SafetyNumber | null` (read-only: `getSession`, then `parseState`).
- `withSession` errors that are not `E2eeError` propagate. A `parseState` failure (`E2EE_INVALID_STATE`/`E2EE_UNSUPPORTED_VERSION`) is returned to the caller as `{ok:false, code}` from a separate check, and the web shows session lost.
- `prekeys.ts`: `PREKEY_ID = 1` and `openConversation(e2ee, self, conv)` returns `{prekey, bundle, invite}`. Delete the rest.

## Wire (protocol 3, `ws/chat.types.ts`, `rest/chats.dto.ts`)

- `E2EE_PROTOCOL = 3`. The hello sends `e2eeDevice: {deviceId, boxPk}` in place of `e2eeDeviceBundle`.
- `PrekeyBundlePublishPayload {v:3, chatId, participantId, bundle: Bundle}` is acked with `{ok: boolean}`.
- `ChatAvailabilityResponse {status, bundle?: Bundle}`: the bundle is present only while the chat is open, seat 2 is free and a bundle is stored.
- `MAX_E2EE_BODY_BYTES = 16384`.

## API

- `e2ee.ts`:
  - `parsedBundle(raw, seat)` runs `parseBundle`, then checks `deviceId === seat.participantId` and `boxPk === seat.boxPk`; otherwise null.
  - `isAcceptableE2eeBody(body, chatId, sender, recipient: string | null)` checks the byte cap, `parseMessage`, canonical JSON, the AD's conversation, sender and recipient, and refuses when `recipient` is null.
  - Hello validates `boxPk` as canonical base64url of 32 bytes, and the `deviceId` as the library's identifier rule (1 to 128 bytes).
- **Publish:** allowed only for `seat.creator`. First publish wins, an identical republish is ok and a different one is refused (S4 rules).
- **SendMessage:** the recipient is the other seat's `participantId`, or null.
- **Availability** returns the bundle as above.
- **Reports:** only the type changes. Stored reports hold only verdicts and plaintext, so they stay readable.

## Web storage

- `brnr-chat:<dbId>` with stores `kv`, `sessions` (key conversationId) and `prekeys` (key prekeyId), at version 1.
- `putSession` runs one readwrite transaction over `sessions` and `prekeys`, with the version check and `deletePrekeyIds`, and keeps the `checkpoint` crash seams.
- `withLock` uses `navigator.locks` (`brnr-e2ee:<conv>`), with the in-tab fallback.
- The seats database is `brnr-seats-3`.
- The launch sweep (`sweepEndedChats`, first run) deletes every `indexedDB.databases()` name that starts with `brnr-`, except names starting with `brnr-chat:` and `brnr-seats-3`. Test case name: "launch sweep deletes old databases only" (C22).

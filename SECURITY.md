# Security Policy

## Responsible Disclosure

BRNR is an end-to-end encrypted messaging application. Security vulnerabilities could directly
harm real users. We take security reports seriously and will respond promptly.

**Contact:** ashwinsathyan19@gmail.com  
**Response commitment:** We will acknowledge your report within 48 hours and provide a status
update within 7 days. We aim to resolve critical issues within 30 days.

### In-scope

- E2EE vulnerabilities (key leakage, broken forward secrecy, ratchet bypass)
- Authentication bypass or session hijacking
- Data exposure (messages, seat secrets, chat codes, sealed reports)
- Server-side injection vulnerabilities (SQL injection, header injection)
- CORS or WebSocket origin bypass that allows cross-origin data access
- Wipe or quick-exit bypass or circumvention

### Out-of-scope

- Social engineering attacks
- Physical device access attacks
- Denial-of-service attacks against the backend
- Vulnerabilities in third-party dependencies (report those upstream)
- Issues that require a fully compromised device

### Process

1. Email your findings to ashwinsathyan19@gmail.com with subject `[BRNR Security]`
2. Include: description, reproduction steps, potential impact, and any proof-of-concept
3. Do **not** post details publicly (issues, forums, social media) before a fix ships
4. We will coordinate a disclosure timeline with you before any public release

The same contact is published at `https://brnr.ashwinsathian.com/.well-known/security.txt`
(RFC 9116).

We do not currently offer a bug bounty programme, but we will credit you in the release
notes (with your permission).

### Source availability

BRNR's code is public at https://github.com/AshwinSathian/brnr under the AGPL-3.0 (since
2026-12-06; it was proprietary from mid-2026 until then), and `brnr-e2ee` at
https://github.com/AshwinSathian/brnr-e2ee under MIT. The app's Settings links to the exact
commit it was built from. BRNR has not had an independent security audit.

You can also report privately through GitHub: Security > Report a vulnerability on the
repository.

---

## Decision log

Dated owner decisions on the open questions of the 2026-07-12 audit (OQ1–OQ6). The RFC that
raised them was removed after execution; this list is the record.

- **OQ1 (web identity persistence), OQ2 (one-time prekey batch size) and OQ4 (identity-change
  UX)** no longer apply. Web identity became one identity per chat on 2026-10-27 (D3, kept in
  protocol 3). Protocol 3 (2026-12-04) has no one-time prekeys and no pins that could change.
- **OQ3 (deprecation window between protocol versions):** none. Each cutover is hard: every
  client and the server speak exactly one E2EE protocol, now protocol 3.
- **OQ5 (panic-wipe confirmation):** one confirmation dialog with Cancel focused (D12, owner
  decision 2026-10-27).
- **OQ6 (external audit vendor):** not commissioned. Vendor, contract and budget are the owner's
  decision. Scope: `docs/external-security-audit-scope.md`.

# BRNR E2EE Security Notes

**Neither BRNR's end-to-end encryption nor the `brnr-e2ee` library has had an independent
security audit.** The library's SPEC.md, THREATMODEL.md and SECURITY.md at tag `v2.0.0` of
[AshwinSathian/brnr-e2ee](https://github.com/AshwinSathian/brnr-e2ee) are the normative
description of the protocol. "SPEC §n" below refers to that SPEC.

## Protocol (E2EE protocol 3, `brnr-e2ee` 2.0.0)

- **Library.** brnr-web, brnr-worker and brnr-contracts use `brnr-e2ee` 2.0.0, suite
  `x25519-mlkem1024-chacha20poly1305-sha256-v3`: a hybrid handshake (three X25519 exchanges, one
  ML-KEM-1024 encapsulation and the invite's `psk`, SPEC §6) and the Double Ratchet with
  ChaCha20-Poly1305 and a random 12-byte nonce (SPEC §7). Primitives come from `@noble/curves`,
  `@noble/ciphers`, `@noble/hashes` and `@noble/post-quantum` 0.7.1. There are no signatures, no
  one-time prekeys, no signed-prekey rotation and no session recovery.
- **Distribution.** The library comes from npm, pinned to the exact version in each workspace,
  with its sha512 in `package-lock.json`. Each release is published from the library's GitHub
  Actions workflow through npm trusted publishing with a provenance attestation. `npm audit
  signatures` checks it in CI, `check:all`, the setup command and the three deploy scripts (`npm -w
  brnr-web run deploy`, `npm -w brnr-site run deploy`, `npm -w brnr-worker run deploy`). Installs never run
  lifecycle scripts (`.npmrc` `ignore-scripts=true`).
- **E2EE only.** The server accepts only hellos with `e2eeProtocol: 3` (anything else gets
  `CLIENT_OUTDATED`) and only E2EE message bodies. Clients neither send nor display plaintext.
- **One code path.** The caller-side flows live once in `brnr-contracts/src/e2ee/`: `sendText`
  (which founds the session from the invite), `receiveMessage` (which accepts it) and
  `sessionSafetyNumber`. Every encrypt and decrypt goes through the library's `withSession`.

## Invites and the one session

- **Roles.** The chat's creator (seat 1) is the responder and the joiner (seat 2) the initiator.
  `conversationId` is the chat code, and the prekey id is always 1.
- **The creator** makes the chat's identity and prekey, stores the prekey, and builds the bundle
  and the invite (`createInvite`: a SHA-256 commitment to the bundle, and a 32-byte `psk`). It
  publishes the bundle over the socket and shows the link only after the server acks. It stores
  no invite: it rebuilds the invite from the stored prekey whenever the waiting card needs the
  link.
- **The link** is `/c#<code>.<ttl>.<commitment>.<psk>`. The invite rides only in the URL
  fragment, which browsers don't send. No request, socket frame or log carries it.
- **The joiner.** JoinPage parses the fragment and calls `POST /v1/chats/availability`. While
  seat 2 is free, the answer includes the creator's public bundle. Join shows only once
  `verifyBundle` says that bundle matches the link's commitment. Until then the page says
  "Checking the link…"; with no bundle, a failed check, or no answer after 5 s it says "Not ready
  yet. Try again in a moment." (a later answer can still bring Join). A bundle that doesn't match
  says "This link is damaged.", and a link without an invite (an old link or a bare code) says
  "This link is cut short.". None of these claims anything. On Join, the bundle and invite go
  into the chat's database and the history entry is replaced with `/chat`.
- **Founding.** After its claim, the joiner founds the chat's one session with `initiateSession`
  (which checks the bundle against the commitment again) and sends a hidden
  `{"_brnrControl":"connect"}`. The creator accepts it with `acceptSession`, which checks the
  `psk` tag before any ML-KEM work. The prekey is deleted in the same transaction that stores the
  session. The creator then sends its own connect (SPEC §8 consumer rule) and the messages it
  queued while waiting. The joiner deletes its stored invite once its session is stored. Each
  side sends its connect again once per hello while it still owes one (the joiner until the
  creator answers, the creator after accepting); duplicates are hidden controls.
- **What each side sees.** The creator's waiting card offers the link (Copy link, share, QR) only
  once the server has acked its bundle, and the menu's Copy link only until the contact joins.
  The header says "Joined, connecting…" until the session is ready and the safety number is
  computed, and only then "Encrypted".
- **Couldn't connect.** With both sides connected and the contact present, 60 s without a ready
  session sets a notice; any break in those conditions restarts the clock. The creator sees
  "They joined, but the chat couldn't connect. Start a new chat and send them the new link." with
  a Start a new chat button; the joiner sees "Couldn't connect to them. Ask them to start a new
  chat and send you a new link." The header says "Couldn't connect". It is a notice, not an end:
  it clears if the session becomes ready.
- **Only the joiner founds, and nothing re-founds.** A message that fails to decrypt is dropped
  and changes nothing (SPEC §8). A device whose session is lost, or no longer parses, stops the
  chat and shows "This chat can't continue here." ("This browser no longer has the keys for it.
  They won't be told."). Its only action is Start a new chat, which forgets the chat in this
  browser; nothing is sent to the server, and the seat ends with the chat. Messages still queued
  become Not sent.
- **Authentication.** The commitment authenticates the creator, and `psk` the joiner (SPEC §5.3,
  §6). There are no TOFU pins and no signing keys.

## Keys and storage (web)

- **One identity per chat (D3).** Each chat has its own X25519 device identity, prekey and
  session in its own IndexedDB database `brnr-chat:<dbId>`, with stores `kv`, `sessions` and
  `prekeys`. `dbId` is random and kept in the seat, so no database name shows the chat code
  (ZSEC-2). `putSession` writes the session and deletes the consumed prekey in one readwrite
  transaction. `navigator.locks` serialises work across tabs.
- **Seats.** A separate `brnr-seats-3` database holds each chat's seat secret, its end time and
  whether this browser created the chat. A chat's database and seat are deleted when this browser
  wipes or leaves it, when Start a new chat is chosen on the session-lost screen, and by the
  sweep once its end time has passed.
- **Launch sweep.** The first sweep after each launch deletes every IndexedDB database whose name
  starts with `brnr-` and isn't `brnr-chat:<dbId>` or `brnr-seats-3`. 1.x key stores are deleted,
  not migrated.
- **The server's copy of the bundle** lives until the chat ends, which deletes it. Only the
  creator's seat may publish. The first publish wins, an identical republish is a no-op and a
  different one is refused.

## Trust model

- **Seats keep out other people with the code, not the server.** Each chat has two seats. A
  browser claims one with a 32-byte secret it generated (the server stores its SHA-256) and the
  chat-scoped `boxPk` from its hello's `e2eeDevice`. Every later hello must present both, and the
  secret is checked first (`hello` in `brnr-worker/src/room.ts`). Seats are never reissued: a
  seat that left still counts (D2). Only an explicit claim (the Join tap, or creating the chat)
  can take a free seat. A server that controls the room's storage can still seat anyone; the
  invite and safety numbers are the defence against that.
- **No stored record links two chats.** There are no accounts, sign-in tokens or device registry.
  Each chat has its own device identity and seat secret, and its own room. The Worker reads the
  client's IP only to key rate limits (`brnr-worker/src/limits.ts`), never stores it, and strips
  it before a request reaches a room. While connections are live, Cloudflare's network sees the
  same IP behind them.
- **Codes** are 12 Crockford base32 characters (60 bits), generated by the server. The API takes
  them only in POST bodies and the socket's hello frame, never in a URL (D5). A room is named by
  `roomRef = base64url(SHA-256("brnr-room|" + code))`, and the server never stores the code
  outside a sealed report.
- **Safety numbers v2** (SPEC §11) are computed from the session. They cover the founding
  handshake and the creator's prekey, including its ML-KEM key: 60 digits in 12 groups. Web shows
  the digits, a Copy button and a QR of `brnr-sn:` plus the library's 66-byte direction-bound
  payload, which the other phone can scan (BarcodeDetector where the browser has it; the page's
  Permissions-Policy allows `camera=(self)`). A scan is checked with
  `verifySafetyNumberPayload`, so scanning your own code never matches. "They match. Mark
  verified." stores `verifiedAt` in the chat's database. Comparing safety numbers is the only
  check against someone who holds the invite.

## Server storage (Durable Objects)

- **One SQLite-backed Durable Object per chat** (`ChatRoom`), plus `Quota` (today's count of new
  chats, nothing about who made them) and `ReportInbox` (sealed reports). Every write goes through
  `brnr-worker/src/store.ts`. A room writes only: chat timing and state; per seat a random
  participantId, `boxPk`, SHA-256 of the seat secret and state; the creator's bundle (public
  keys); per message the canonical `MessageV3` without `ad.conversationId`, random ids, the
  sender's seat letter, times and the burn flag. No chat code, IP address, readable nickname or
  plaintext.
- **How long.** A message is deleted when it expires (reads hide it at once; the hourly sweep
  frees the row) or when the chat ends. Every chat ends 24 h after it was created, or earlier
  when both leave, one wipes or blocks, its budget runs out, or a session chat stays empty past
  its grace. Ending deletes every message and the bundle and clears each seat's secret hash; the
  rest stays as a tombstone until 24 h after the chat's scheduled end, when the room deletes all
  its storage.
- **Recovery history.** SQLite-backed Durable Objects can restore their storage to any point in
  the past 30 days
  ([PITR API](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/#pitr-point-in-time-recovery-api)),
  so anything above can be brought back for up to 30 days after it was deleted. That is why only
  ciphertext, public keys, hashes and random ids are ever written.
- **Logging is off.** `observability` is off in `brnr-worker/wrangler.jsonc`, and the Worker
  doesn't log. Cloudflare's edge sees every request; what it records is outside this repo.

## Drops: request links, notes and contact links

One SQLite-backed Durable Object per drop (`Drop`), named by SHA-256 of its random id; the id
rides in POST bodies and link fragments only. A drop stores its kind, state, expiry, SHA-256 of
its owner secret, and sealed items: a request's one answer or a contact link's knocks, each
sealed to an X25519 key that exists only in the link's fragment and the owner's device
(`brnr-contracts/src/seal.ts`, XChaCha20-Poly1305 with a key from HKDF over X25519). A note
stores ciphertext whose key is only in the link. A contact link also stores up to 5 push
endpoint URLs. The server can't open any item.

- **How long.** A request or note is deleted when read, or at its expiry (10 minutes, 1 hour or
  24 hours). A contact link is deleted 30 days after its owner last checked it, or when closed.
  Taken items are deleted at once, or, when the owner takes with `keep`, once the owner acks
  them; a request with its answer acked is done. PITR (above) applies.
- **Abuse limits.** Creates take no Turnstile (agents can't solve one): 2 a minute per IP and
  1,000 a day across BRNR. A contact link takes at most 20 waiting knocks and 10 an hour, and
  each knock spends a real chat's one knock, so the chat's own Turnstile and cap apply.
- **Accepted: links are bearer secrets.** Whoever holds a note link reads the note, once; whoever
  holds a request link can answer it, once. A request link in the wrong hands is a phishing
  tool, so its page says BRNR doesn't know who made it. `brnr-mcp` shows links through MCP URL
  elicitation where the client supports it, so the model never sees them; elsewhere it returns
  the link for the model to show, and a note link passes through the model's context, though the
  value doesn't. Its open requests' private keys are files under its state directory, mode 600,
  deleted once answered or expired.
- **Passkey backup.** A `vault` drop holds the contact links' keys sealed with a key derived
  from a passkey's PRF output (docs/plans/drops/PLAN.md). Whoever can use that passkey, through
  any device it syncs to, can restore and use those links. The server holds the ciphertext and
  SHA-256 of a PRF-derived owner secret; it never sees the passkey or the PRF output. Without a
  backup, clearing site data loses every contact link on that browser.

## Storage limits (ZSEC-1)

These bound what one client can make the server store or bill; the constants are in
`brnr-worker/src/room.ts` unless named otherwise.

- **No message is stored until both seats are claimed.** A send to a chat with one seat gets
  `NOT_READY`: a client can only encrypt to a contact who has joined.
- **Per chat:** at most 500 live messages and 2 MiB of stored bodies (`CHAT_STORAGE_FULL`), 8
  sockets, and one budget of 400 billed units for its whole life. When the budget runs out the
  chat ends with reason `limit`. Per-socket frame limits refuse a frame with `RATE_LIMITED`.
- **Per IPv4 address or IPv6 /48:** every request that reaches a Durable Object shares one limit,
  counted by Cloudflare's Rate Limiting binding (`RL_ROOM` in `brnr-worker/wrangler.jsonc`), so
  BRNR stores no count and no IP. A request without `CF-Connecting-IP` gets 503.
- **New chats** need a Cloudflare Turnstile token for the action `create` from
  `TURNSTILE_HOSTNAMES` (`human` in `brnr-worker/src/index.ts`): the invisible widget first, the
  managed one only when it fails, each with its own secret. The Worker sends siteverify the token
  without the client's IP, doesn't store the answer, and refuses with 403 `CHALLENGE` before
  the cap is counted. Then a global daily cap (`DAILY_CHAT_CAP`, the `Quota` object); past it a
  create gets `BUSY`.
- **Outsiders and seats pay from different pools.** A socket whose subprotocol carries its seat
  secret (`brnr.seat.<secret>` beside `brnr.v1`) is proven at upgrade and billed to the chat's
  own budget; anything else spends the outsider pool (`OUTSIDER_CAP`), so someone holding only the
  code can't lock the seats out. A lookup of a full chat costs nothing.
- **Reports** are size-checked (`reportPayloadBytes`, at most 64 KiB sealed) before the room
  counts them, so an oversized report gets 413 `TOO_LARGE` and spends nothing. Reports stop at
  `REPORTS_PER_SEAT` per seat and `REPORT_CAP` in all (`brnr-worker/src/reports.ts`).

## Server-side checks

- The hello's `e2eeDevice` is `{deviceId, boxPk}`. `boxPk` must be canonical base64url of 32
  bytes, and `deviceId` 16 to 64 base64url characters (`PARTICIPANT_ID_REGEX`). The seat binds
  that `boxPk`.
- A published bundle must pass the library's strict parse (`parseBundle`) and carry the seat's
  device id and `boxPk`; otherwise `BAD_PAYLOAD`. The server can't vouch for a bundle beyond
  that. Only the invite's commitment authenticates it (SPEC §5.2).
- An E2EE body must be the canonical JSON of a valid `MessageV3`
  (`canonicalJson(parseMessage(body))`), at most 16,384 bytes (`MAX_E2EE_BODY_BYTES`, equal to
  the library's `MAX_WIRE_BYTES`). Its associated data must name the chat, the sending device and
  the other seat's device. With no other seat, nothing is accepted. The room stores the body
  without `ad.conversationId` and puts it back from the requester's own frame when it hands the
  message out. The server never decrypts.

## Reports (D14)
- A report carries, per message, the stored envelope id, the `MessageV3`, its message key and
  the plaintext (`buildReportDisclosure`, disclosure v3). The server checks that the message is
  exactly what it stored and that it came from the *other* seat, then runs
  `verifyReportDisclosureItem`. Each item is marked verified or not. The reporter must hold a
  seat (seat secret).
- The Worker then seals the report to the reviewer's X25519 public key (ECIES: X25519,
  HKDF-SHA-256, AES-256-GCM; `brnr-worker/src/seal.ts`). The seal holds the chat code, the time,
  the category, each item's envelope id, plaintext, verdict and sender seat, and the note, with
  no library structure. `ReportInbox` keeps only the sealed blob, until the end of the UTC day 30 days
  after filing (up to 31 days). The private key
  stays off Cloudflare; `scripts/review-reports.mjs` fetches and opens reports locally.

## Quick exit (web)
- Esc twice in a chat, or Quick exit in the ⋮ menu, empties the page and replaces the current
  history entry with `about:blank`, so Back can't restore the chat and the tab shows no BRNR name.
  This tab forgets the chat (sessionStorage), and `localStorage` keeps only the exit time
  (`brnr.exitedAt`, never a code) so Start lists no chat opened before it. That time is dropped
  2 days later, after the seat sweep has removed every older seat.
- The chat itself stays open, as Settings says: anyone with its code or link, including from this
  browser's history, can come back to it.

## Panic wipe behavior
- Panic wipe ends the chat on the server: every message and the stored bundle are deleted and
  each seat's secret hash is cleared. The tombstone stays until 24 hours past the chat's scheduled
  end, so late hellos learn it was wiped. The room acks the wipe before it ends the chat and
  closes its sockets (D11).
- Locally it deletes the chat's database (identity, prekey, session and any stored invite) and
  its seat, and clears in-memory plaintext.

## Metadata and padding
- Plaintext is padded to the library's buckets (64 bytes to 8 KiB) before encryption; E2EE
  messages carry no separate length field.
- The server sees who talks in which chat, when, ciphertext size buckets and the founding
  handshake (no header encryption or sealed sender). It stores each message's view-once flag,
  which it needs to delete the message when it's opened (the client's own copy of the flag rides
  inside the E2EE plaintext), and relays presence, typing and read receipts without storing them.
  Until the creator's connect arrives, every message the joiner sends carries the founding
  handshake, so those messages are larger.
- The two `connect` control messages are ordinary E2EE messages. Each causes a stored history
  entry; the receiving client hides it.

## Push notifications
- Only contact links push (docs/plans/drops/PLAN.md). A browser that turns notices on registers
  its Web Push endpoint URL on each of its contact links, at most 5 a link. The Worker sends an
  empty POST signed with its VAPID key (RFC 8292): no payload, so the push service learns that
  something happened on that endpoint and when, and nothing about the chat or the visitor. The
  service worker shows a fixed "Someone wants to chat" notice.
- Endpoints must be on a known push service host (Google, Mozilla, Apple, Microsoft), so the
  Worker never fetches an arbitrary URL. An endpoint that answers 404 or 410 is forgotten.
- No FCM, APNs or Expo push tokens are stored. Native push will need its own review.

## Accepted limits

The owner accepted each of these. The library's own accepted risks (SPEC §18, THREATMODEL.md)
also apply: no independent audit, no post-quantum post-compromise security, no constant-time
claim for ML-KEM in JavaScript, no zeroisation of keys, and no detection of restored state.

- **The web app's host can read the invite.** On web, whoever serves the JavaScript can read the
  URL fragment, and with it the commitment and `psk` (SPEC §18). The invite protects against the
  network and the message server, not against whoever controls `chat.brnr.ashwinsathian.com`
  (a Cloudflare Worker) or its build. Why accepted: SPEC §18 lists it as a limit of any web client, and BRNR ships only on
  the web for now. *Would change with:* a native client, or web code delivered and pinned
  outside BRNR's own server.
- **A link opened in full can stay in browser history.** JoinPage keeps the fragment in the URL
  until Join, so a reload before Join still works, and then replaces the tab's history entry with
  `/chat`. That removes the link from Back, not from the browser's global history: the visit was
  recorded with the full link, invite included, and may sync to the profile's other devices.
  Why accepted: the invite is a one-use secret; once the session is founded the creator's prekey
  is gone, and when the chat ends everything is. *Would change with:* a way to join that never
  puts the invite in a URL, since removing the fragment after load can't take it out of history.
- **A damaged or wrong `psk` still takes seat 2.** JoinPage checks the bundle against the
  commitment, not the `psk`, so a link with a damaged `psk` (or a hostile client holding only the
  code) can claim seat 2. The creator drops the founding message at its `psk` tag check, so the
  chat can never be founded. While both are connected and present, each side shows the
  couldn't-connect notice after 60 s, and the creator's prekey stays. The people
  involved have to start a new chat. Why accepted: owner decision 2026-12-04; the cost is one
  lost chat, never a readable one. *Would change with:* a join token derived from the invite
  that the server checks before it gives out seat 2 (a planned follow-up).
- **Seats bind the box key without proof of possession.** A seat records the `boxPk` from the
  hello, and the server never checks that the client holds the private key: 2.0 dropped
  signatures by design. The 32-byte seat secret is what authenticates a rejoin, and it is checked
  first. A copied `boxPk` can't found a session: that needs the `psk` and the matching private
  key. *Would change with:* a key-possession challenge in the hello, if the seat secret alone
  ever proves too weak.
- **Some events follow a decrypt, so the server learns some decrypt outcomes.**
  `docs/external-security-audit-scope.md` lists every event a client sends after a decrypt. In
  short: the creator's connect follows at once the message that founded the session.
  `MessageBurn` follows only a view-once message that decrypted and was revealed. `MessageSeen`
  goes for each received message row that is half on screen while receipts are on, readable or
  not, but never for a message that decrypted to a hidden control or reaction. A server that
  forges or alters messages can therefore tell some successful decrypts from failed ones, and
  when they happened. Error codes never leave the device (SPEC §16 item 8). Why accepted:
  forged messages never decrypt, so this tells the server about delivery and attention, not
  content, and it can already drop or delay any message. *Would change with:* receipts sent
  inside the E2EE channel, or on a schedule that doesn't depend on the decrypt.
- **Mobile can't talk to web.** brnr-mobile is still on `brnr-e2ee` 1.1.0 (protocol 2), and the
  server refuses its hellos with `CLIENT_OUTDATED`. Mobile is excluded from `verify`, `check:all`
  and CI. Web and mobile must ship together: mobile moves to protocol 3 before it is released
  again.
- **Skipped message keys are deleted by time, not by event:** keys for out-of-order messages
  live up to 30 days or until 2,000 are held, then the oldest go (SPEC §15). BRNR messages live
  at most 24 hours in the server's live storage (Cloudflare's recovery history keeps the
  ciphertext up to 30 days more), so this bounds exposure.
- **No phone timing.** A worst-case decrypt (2,000 skips and a DH ratchet) takes about 17 ms on
  node on a laptop (`docs/e2ee-hermes-timing.md`). Protocol 3 hasn't been timed on Hermes or on a
  phone.
- **Restored backups** of session state would let the server replay messages, and reuse message
  keys (SPEC §18). The web store is never exported, and nothing detects a restore.
- Multi-device, groups, key backup and sealed sender are out of scope.

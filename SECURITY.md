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
- Data exposure (messages, tokens, device identifiers)
- Server-side injection vulnerabilities (Redis injection, header injection)
- CORS or WebSocket origin bypass that allows cross-origin data access
- Wipe or quick-exit bypass or circumvention

### Out-of-scope

- Social engineering attacks
- Physical device access attacks
- Denial-of-service attacks against the self-hosted backend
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

BRNR is proprietary and its repository is private. Its security does not depend on the code
being secret: the web and mobile clients ship their code to every user and can be inspected.
BRNR has not had an independent security audit. Copies of the repository published before the
switch to a proprietary licence remain under the AGPL-3.0 terms they were released under.

---

## E2EE Hardening RFC: Open Question Decisions (2026-07-12)

Source: `PLAN-e2ee-security-hardening.md` (E2EE & Chat Security Hardening RFC, since removed after
execution). Recorded here per the RFC's own requirement that every Open Question have a dated
acceptance decision on the record.

- **OQ1 (Web identity persistence)**: **Persist.** Web device identity (signing/box/signed-prekey
  keypairs) moved from `sessionStorage` (regenerated every tab) to `IndexedDB` (survives browser
  restarts), matching mobile's `expo-secure-store` persistence model. Decided 2026-07-12 by the
  project owner. Rationale: per-tab regeneration made TOFU pinning (C-2) meaningless beyond a single
  open tab. Every new tab was a fresh trust-on-first-use event with no continuity. A stable
  cross-session identity is a prerequisite for the pinning and safety-number verification ceremony to
  mean anything. Accepted tradeoff: a device now carries a longer-lived, potentially more
  fingerprintable identity across sessions than before.
- **OQ4 (Identity-change UX)**: **Block until verified.** A detected identity-key change for a
  previously-pinned device blocks sending in that conversation until the user explicitly
  re-verifies/acknowledges the new safety number (Signal-style), rather than a dismissible banner.
  Decided 2026-07-12 by the project owner.
- **OQ2 (OTP batch size / watermark)**: Accepted as proposed, batch size 20, replenish watermark 5.
  Decided 2026-07-12 (Phase 3 kickoff), to be revisited if telemetry shows a mismatch with real
  reconnect/churn patterns.
- **OQ3 (v2→v3 deprecation window)**: **Superseded.** The project owner instructed a hard cutover
  ("complete disregard to backwards compatibility... only the latest one remains in the system
  end to end") on 2026-07-13, before this deprecation window was ever needed. There is no v2 code
  path, no capability negotiation, and no dual-protocol period anywhere in the system. Every client
  and the server speak exactly one E2EE suite. `e2ee_session_version_total` was removed as a metric
  since there is nothing left to track adoption of.
- **OQ5 (Panic-wipe confirmation)**: Confirmed intentional (see "Panic wipe behavior" below). No
  confirmation step added; unilateral, no-confirmation wipe is the deliberate design (burner-chat
  product tone: the entire point is that a user under duress can wipe instantly with zero extra taps).
- **Superseded for web, 2026-10-27** (`PLAN-web-loupe-remediation.md`, Phase 2): **OQ1** — web
  identity is now one identity *per chat* (D3), deleted when the chat ends, so a browser can't be
  linked across chats. **OQ4** — a key change no longer blocks until re-verified: it ends the chat
  for that browser (D9). A seat is bound to the chat-scoped signing key, so a genuine contact can't
  change keys and keep their seat; a change can only be key substitution or a new person.
  **OQ5** — wipe now has one confirmation dialog with Cancel focused (D12, owner decision); the
  double-click hazard is removed instead.
- **OQ6 (External audit vendor)**: Not commissioned as part of this engineering pass. Vendor
  selection, contracting, and budget are a follow-on business decision for the project owner. Scope
  document prepared: `docs/external-security-audit-scope.md`.

# BRNR E2EE Security Notes

**BRNR's end-to-end encryption has not had an independent security audit**, and neither has
the `brnr-e2ee` library it uses. The library's own SPEC.md, THREATMODEL.md and SECURITY.md
(public repository [AshwinSathian/brnr-e2ee](https://github.com/AshwinSathian/brnr-e2ee)) are the
normative description of the protocol.

## Protocol (E2EE protocol v2, `brnr-e2ee` 1.1.0)

- **Library.** Every client encrypts with `brnr-e2ee`, suite
  `x25519-xchacha20poly1305-sha256-v1`: X3DH key agreement (4-DH when the responder has a one-time
  prekey, 3-DH otherwise), the Double Ratchet, and Sesame-style management of up to three
  sessions per peer device with routing by session id. Primitives are X25519, Ed25519,
  XChaCha20-Poly1305, HKDF-SHA256, HMAC-SHA256 and SHA-256/512 from `@noble/*`.
- **Distribution.** The library comes from npm, pinned to an exact version in every workspace,
  with its sha512 in `package-lock.json`. Each release is published from the library's GitHub
  Actions workflow through npm trusted publishing and carries a provenance attestation; `npm
  audit signatures` checks it in CI, `check:all` and the setup and deploy scripts. Installs never
  run lifecycle scripts (`.npmrc` `ignore-scripts=true`).
- **E2EE only.** The server accepts only protocol-v2 clients (`e2eeProtocol: 2` in the hello)
  and only E2EE message bodies. Clients neither send nor display plaintext. Nothing can be sent
  until the peer has joined and its bundle has been verified and pinned.
- **One code path.** Both clients run the same caller-side flows
  (`brnr-contracts/src/e2ee/`): the receive and conflict flow, recovery and refresh with a
  `session-refresh` control message, the delete path and the prekey lifecycle. Every encrypt
  and decrypt goes through the library's `withSession`.

## Keys and storage

- **Device identity.** One Ed25519 + X25519 identity per registered device, bound to its
  `deviceId`. A new `deviceId` (for example after a panic wipe) discards every old key,
  session and pin.
- **Signed prekeys** rotate every 7 days; a retired SPK and its replay set are kept 48 hours
  (the longest offline-delivery window is 24 h messages plus a 30 min bundle), then deleted.
  **One-time prekeys** are generated in batches of 20, ids come from persisted counters and are
  never reused, and each is deleted 72 hours after upload. The server hands out an OTP at most
  24 hours after it was published and never pools an `otpId` twice.
- **Web** keeps one IndexedDB database per chat (`brnr-e2ee-v2:<dbId>`): that chat's own
  device identity, prekeys, sessions and pin (D3). `dbId` is random and kept in the seat, so no
  database name shows the chat code (ZSEC-2). One transaction writes a session, its recovery
  tracker, OTP deletions and replay records together. `navigator.locks` serialises work across
  tabs, and an exclusive lock per chat keeps one tab per seat. A separate `brnr-seats` database
  holds each chat's seat secret and end time. A chat's database and seat are deleted when this
  browser wipes or leaves it, and at startup once its end time has passed. A chat the
  server reports as ended or unknown keeps its pin until then, so a server can't reset trust by
  faking an end.
- **Mobile** keeps sessions in two-slot files encrypted with XChaCha20-Poly1305 under a
  wrapping key in SecureStore. Every SecureStore item holding E2EE keys, pins or participant ids
  uses `WHEN_UNLOCKED_THIS_DEVICE_ONLY`, so it never moves to another device. Because keychain
  items survive app deletion and same-device restores while files do not, a sentinel file marks
  the session container: keychain state without it (reinstall, restore) is discarded and a new
  identity is made. Chats not opened for 7 days lose their sessions, pin and participant id. Session files are excluded from iOS backups (a local Expo
  module) and Android backup is disabled (`allowBackup: false`). OTP deletions follow the
  session write and are tracked by version-aware tombstones, so an OTP is never deleted before
  the session that used it is durable. Mobile passes the platform CSPRNG to the library and
  installs a WebCrypto polyfill before the library loads, so `@noble/curves` can blind scalar
  multiplications.

## Trust model

- **TOFU per chat.** BRNR chats are 1:1, so each chat pins one peer identity from the first
  bundle that passes `verifyDeviceBundle`. Any later bundle with another device or other keys,
  whichever participant the server attributes it to, re-pins the chat as **blocked**, ends its
  sessions and, on web, ends the chat for this browser (D9): the seat secret is dropped, queued
  messages are marked not sent, and the pin stays until the chat's end time.
- **Seats keep out other people with the code, not the server.** Each chat has two seats. A
  browser claims one with a 32-byte secret it generated (the server stores its SHA-256) and the
  chat-scoped signing key from its verified hello bundle; every later hello must present both
  (D1). Seats are never reissued: a seat that left still counts (D2). Only an explicit "claim"
  (the Join tap, or creating the chat) can take a free seat. A server that controls Redis can
  still seat anyone; safety numbers are the defence against that.
- **Contacts can't link chats; the server can, per tab.** Each chat has its own device
  identity, but a tab keeps one burner session (sessionStorage), so chats opened in one tab share
  a burner userId in the server's records and hellos (≤ 24 h). API logs no longer name deviceIds.
- **Codes** are 12 Crockford base32 characters (60 bits), generated by the server. Share links
  carry them in the URL fragment (`/c#<code>`), which browsers never send; the API takes them only
  in POST bodies, and logs replace them with a per-process hash (D4, D5).
- **Pinned keys only.** The peer box key the library checks a handshake against always comes
  from the pin, never from the message (SPEC §19.4). A handshake with any other key fails.
- **Safety numbers** use the library's libsignal-style fingerprint over each device's signing
  key with its `deviceId` as the stable id (BRNR has no accounts): 60 digits in 12 groups. Web
  shows the digits only (no emoji), a Copy button and a QR of `brnr-sn:<digits>` that the other
  phone can scan (BarcodeDetector, where the browser has it; the page's Permissions-Policy allows
  `camera=(self)` for this). "They match. Mark verified." stamps the pin with `verifiedAt`; a
  key change makes a new pin without it.
- **The v2 cutover reset all pins.** Every identity key is new, so every chat starts again from
  trust on first use. Compare safety numbers again.
- **First contact** is still trust on first use: without comparing safety numbers, a server
  that substitutes keys before the first pin is not detected.

## Server storage (Redis)

- **BRNR has its own Redis** (`infra/redis/`, decided 2026-11-06 as O3, SEC-2/TO-15): `127.0.0.1:6380`
  only, password required (`~/.brnr/redis/auth.conf`, mode 600), ACL users that cannot run
  `@dangerous` commands (SAVE, BGSAVE, CONFIG, FLUSH*, SHUTDOWN), `maxmemory 256mb` with
  `noeviction`, and **no persistence** (`save ""`, `appendonly no`). Nothing BRNR stores reaches
  disk or Time Machine. When a key is deleted or expires, it is gone. A Redis restart drops every
  chat, seat and token; clients see `CHAT_NOT_FOUND` and start a new chat. For a 24-hour burner
  that is the right trade.
- Production uses db 0 as user `default`. The jest specs and the local test stack use db 15 as
  user `brnr-test`, which can only touch `brnr-jest:*` and `brnr-e2e:*` keys; `realRedis` also
  refuses any db but 15.
- Until 2026-11-07, BRNR shared the machine's Homebrew Redis on 6379 (AOF + RDB, no password).
  After the cut-over, its `brnr*` keys were deleted and its AOF and RDB rewritten, so no copy of
  old BRNR data is left in that instance's files. Older Time Machine snapshots may still hold copies.

## Storage limits (ZSEC-1)

These bound what one client can make the server store; the constants are in `brnr-api/src`.

- **Nothing is stored until both seats are claimed.** A message sent to a chat with one seat is
  refused (`PUT_MESSAGE` in `chat/lua.ts`): a client can only encrypt to a contact who has joined.
- **4 MiB of messages a day per IPv4 address or IPv6 /48** (`STORE_BUDGET_BYTES_PER_DAY` in
  `chat/chat.gateway.ts`), about 2,700 short messages. Each stored message costs its body plus
  1,024 bytes for its records; a send that stores nothing (refused, duplicate) is refunded. Over
  budget, a send gets `RATE_LIMITED`. The /48 bucket comes from `common/net/client-ip.ts`, so
  carrier users who share a /48 share its budget.
- **Per /48 or IPv4, per day:** 200 burner sign-ins (`BURNERS_PER_DAY`, `auth/auth.service.ts`)
  and 200 new chats (`chat/chats.service.ts`); 20 reports per 30 days (`REPORTS_PER_BUCKET`),
  and at most 500 live reports in all (`REPORTS_MAX_LIVE`, `chat/reports.service.ts`).
- **Redis memory guard** (`MEMORY_FOR_NEW_CHATS` and `MEMORY_FULL` in `redis/redis.service.ts`,
  share of `maxmemory`, read from `INFO` at most once a second, failing open after 250 ms): at
  70 % or more no new chat is created (503 `BUSY`); at 90 % or more no new burner, message or
  report is stored (`BUSY`), so token refresh, seat claims and hellos still fit. Messages already
  stored are kept and expire within 24 h. Worst case: about 22 buckets together reach 70 %, about
  28 reach 90 %; none can fill Redis to the point where every write fails.

## Device revocation
- An authenticated user can revoke one of their own devices
  (`POST /devices/revoke`, `brnr-api/src/devices/`). Revocation is idempotent and scoped to the
  owning user's own devices only.
- A revoked device's subsequent chat `ClientHello`s are rejected with the same
  `DEVICE_NOT_REGISTERED` error and disconnect path as an unregistered device. The client learns
  nothing beyond "this device can't proceed." Other devices on the same account are unaffected.

## Server-side checks

- Every uploaded bundle (hello and publish) passes the library's strict parse and both
  signatures, carries no OTP and names the authenticated device; otherwise `BAD_PAYLOAD`.
- An E2EE body must be the canonical JSON of a valid message (`canonicalJson(parseMessage(body))`),
  at most 12,288 bytes (`MAX_WIRE_BYTES`), whose associated data names the chat and the sending
  device. The server never decrypts.
- A hello without `e2eeProtocol: 2` is refused with an "update the app" message.

## Reports (D14)
- A report carries, per message, the stored envelope id, the MessageV2, its message key and the
  plaintext (`buildReportDisclosure`). The server checks the MessageV2 is exactly what it stored,
  that it came from the *other* seat, and `verifyReportDisclosureItem`; each item is stored as
  verified or not. The reporter must hold a seat (seat secret). Reports are kept 30 days,
  encrypted at rest.

## Quick exit (web)
- Esc twice in a chat, or Quick exit in the ⋮ menu, empties the page and replaces the current
  history entry with `about:blank`, so Back can't restore the chat and the tab shows no BRNR name.
  This tab forgets the chat (sessionStorage), and `localStorage` keeps only the exit time
  (`brnr.exitedAt`, never a code) so Start lists no chat opened before it. That time is dropped
  2 days later, after the seat sweep has removed every older seat.
- The chat itself stays open, as Settings says: anyone with its code or link, including from this
  browser's history, can come back to it.

## Panic wipe behavior
- Panic wipe ends the chat on the server: every message, seat and prekey is deleted, and the
  record stays 24 hours past the chat's end so late hellos learn it was wiped. The server acks
  before it tells the room and disconnects it (D11).
- Locally it runs the delete path for the chat (pending OTP deletions and replay records are
  flushed first, then sessions, trackers and the pin are deleted) and clears in-memory
  plaintext. On mobile it also drops the device registration, so the next start creates a new
  identity and discards every remaining key.

## Metadata and padding
- Plaintext is padded to the library's buckets (64 bytes to 8 KiB) before encryption; E2EE
  messages carry no separate length field.
- The server sees who talks in which chat, when, ciphertext size buckets, session ids and
  handshakes (no header encryption or sealed sender).
- `session-refresh` control messages are ordinary-looking short messages. They still cause a
  stored history entry; the receiving client drops them.

## Push notifications
- The API has no push code: no FCM, APNs or Expo push, and no push tokens are stored. Push was
  part of the paused mobile app and will need its own review if mobile resumes.

## Accepted deviations and residual risks
- **Skipped message keys are deleted by time, not by event** (Double Ratchet §8.7): keys for
  out-of-order messages live up to 30 days or until 2,000 are held, then the oldest go. BRNR
  messages live at most 24 hours on the server, so this bounds exposure acceptably.
- A hostile server can force up to three session re-initiations per chat per day, delaying a
  genuine recovery by up to a day (library THREATMODEL).
- A worst-case message (2,000 skipped keys) takes about 0.6 s to decrypt on Hermes on a laptop
  and likely 1–2 s on a phone (`docs/e2ee-hermes-timing.md`).
- Restored backups of session state would lose messages; the stores prevent backups rather than
  detect rollback.
- Multi-device, groups, key backup and sealed sender are out of scope.

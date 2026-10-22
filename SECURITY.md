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
- Panic wipe bypass or circumvention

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
- **OQ6 (External audit vendor)**: Not commissioned as part of this engineering pass. Vendor
  selection, contracting, and budget are a follow-on business decision for the project owner. Scope
  document prepared: `docs/external-security-audit-scope.md`.

# BRNR E2EE Security Notes

## What is protected
- Chat message bodies are encrypted end-to-end using `double_ratchet` (BRNR's single E2EE suite,
  see below) and transmitted/stored as opaque ciphertext bundles (`MessageBodyType.E2EE`).
- The API acts as a blind relay for E2EE message bodies and prekey-bundle relay events; it only handles metadata for routing and TTL.
- Both web and mobile clients verify a peer's device bundle signature (`nacl.sign.detached.verify`)
  before any of its key material is used. Neither client will derive a session from an unverified
  bundle.
- Mobile clients keep E2EE identity and chat secrets in `expo-secure-store`; web keeps device identity
  and TOFU pin state in IndexedDB (survives browser restarts) and ratchet session state in
  `sessionStorage` (cleared per tab). Both only cache decrypted plaintext in local in-memory session
  state for rendering.

## Protocol
- BRNR uses one Double Ratchet suite (`E2eeSuite.DoubleRatchet`, shared implementation in
  `@brnr/crypto`, consumed by both clients; no per-platform duplicate implementation) for 1:1 chats.
- Handshake is X3DH-style: 3-DH (identity, ephemeral, signed-prekey) upgraded to 4-DH whenever the
  responder's one-time-prekey pool has a key available (`one-time-prekey.repo.ts`, Redis-backed,
  atomic single-use pop). Exhaustion degrades gracefully to 3-DH (never blocks or errors the
  handshake) and is observable via `e2ee_opk_missing_total`.
- Key derivation is standard RFC 5869 HKDF-SHA256 throughout (`@brnr/crypto/kdf.ts`), not a hand-rolled
  construction.
- The protocol provides per-message forward secrecy and post-compromise recovery through DH ratchets and chain advancement.
- Bounded skipped-message-key storage for out-of-order delivery and replay rejection.
- There is exactly one implementation of the protocol and one wire format: no legacy fallback, no
  capability negotiation, no version branching. See OQ3 above.

## Trust model
- BRNR uses TOFU (trust on first use) device identity pinning per chat/device, persisted in IndexedDB
  (web) / `expo-secure-store` (mobile) so pins survive app/browser restarts.
- On first observation of a `deviceId`'s identity keys for a given chat+participant, they are pinned.
- If the same `deviceId` later presents different identity keys, the client **blocks sending** in that
  conversation until the user explicitly re-verifies and acknowledges the new safety number (OQ4);
  this is enforced inside the encrypt path itself, not just a UI hint that can be bypassed.

## Known limitation
- Without out-of-band verification, first-contact MITM is still theoretically possible.
- TOFU + pinning prevents silent ongoing key swaps after the initial pin, but does not cryptographically prove the first observed identity was authentic.

## Device revocation
- An authenticated user can revoke one of their own devices
  (`POST /devices/revoke`, `brnr-api/src/devices/`). Revocation is idempotent and scoped to the
  owning user's own devices only.
- A revoked device's subsequent chat `ClientHello`s are rejected with the same
  `DEVICE_NOT_REGISTERED` error and disconnect path as an unregistered device. The client learns
  nothing beyond "this device can't proceed." Other devices on the same account are unaffected.

## Server-side bundle signature verification
- The server verifies a device bundle's signature (`@brnr/crypto`'s `verifyDeviceBundle`, the same
  implementation both clients use) before it is ever persisted to Redis
  (`chat.gateway.ts`'s `onPrekeyBundlePublish`). A bundle with an invalid signature is rejected with
  `BAD_PAYLOAD` and never reaches storage, rather than being silently accepted and only caught later
  by a peer client.

## Panic wipe behavior
- Panic wipe clears server-side stored chat ciphertext/tombstone state (existing server behavior).
- Panic wipe also clears local per-chat E2EE secrets (`pins`, `sender state`, `received sender keys`) and in-memory plaintext caches on mobile.

## Metadata minimization (real padding)
- Clients send only `plaintextLenBucket` (bucket upper bound). The exact `plaintextLen` field no
  longer exists in the wire contract (`brnr-contracts`) or the API DTO; a payload that includes it is
  rejected, not silently accepted.
- Padding is real, not just bucketed metadata: `@brnr/crypto/padding.ts` pads the UTF-8 plaintext
  bytes up to its bucket's upper bound (4-byte big-endian exact-length prefix, stripped on decrypt)
  *before* `secretbox`, so two plaintexts sharing a bucket produce identical-length ciphertext.
- The bucket itself is computed from UTF-8 byte length (`plaintextByteLenBucket`), not JS string
  `.length` (UTF-16 code units), keeping the padded size, the wire metadata, and the real ciphertext
  length consistent even for non-ASCII text (emoji, multi-byte characters).
- Remaining leakage: which bucket a message falls into is still observable (by design; full
  length-hiding would require padding every message to the same maximum size).

## Associated data binding
- Ciphertext keys are bound to associated data including `chatId`, suite, sender participant id,
  sender handle, and optional client/message ids (`deriveBoundMessageKey`).
- The receiver never trusts `senderParticipantId`/`senderHandle` from the incoming message's own
  claimed associated data. That would make the check tautological (a forged envelope could claim
  any sender and "pass" against its own claim). Both fields are independently derived from the
  server-attested roster (`ServerHello`/`ParticipantJoined`) on both web and mobile before comparison,
  so a mismatch is a real, distinguishable failure (`E2EE_INVALID_ASSOCIATED_DATA`), not a
  self-fulfilling one. Session storage is likewise keyed by this trusted roster id, never by an
  attacker-suppliable claim from the message body.
- This prevents valid ciphertexts from being replayed across chats or against a different claimed
  sender.

## Safety-number verification ceremony
- Both clients derive the compared safety-number value via the same shared function
  (`@brnr/crypto`'s `computeSafetyNumber`): PBKDF2-HMAC-SHA256 over the two participants'
  order-sorted identity signing keys, 5000 iterations, formatted as 12 groups of 5 decimal digits.
  A web and a mobile session in the same conversation see byte-identical digit groups.
- Web additionally renders a 6-emoji mnemonic purely as decoration, deterministically derived from
  the same digit groups. It is never an independent value and is never the thing users are asked to
  compare; the digits are.

## Push notification privacy (wake-only payload)
- BRNR push payloads are wake-only and contain only `type: "wake_v1"` and a per-device opaque `wakeToken`.
- BRNR does not include `chatId`, `messageId`, sender identifiers, message content, or message-length metadata in push payloads.
- Push providers can still observe delivery timing and the target push token at transport level.
- Residual metadata leakage: a specific device received a wake signal at time `T`; message details are fetched only after client reconnect/sync over authenticated channels.

## Residual exposures
- Server-visible metadata still includes sender device id, chat id, timing, and traffic volume.
- Multi-device and group SenderKey v2 distribution hardening is out of scope for this 1:1 rollout.

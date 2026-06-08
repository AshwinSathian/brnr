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
3. Do **not** open a public GitHub issue for security vulnerabilities
4. We will coordinate a disclosure timeline with you before any public release

We do not currently offer a bug bounty programme, but we will credit you in the release
notes (with your permission).

---

# BRNR E2EE Security Notes

## What is protected
- Chat message bodies are encrypted end-to-end using `double_ratchet_v2` and transmitted/stored as opaque ciphertext bundles (`MessageBodyType.E2EEv2`).
- The API acts as a blind relay for E2EE message bodies and prekey-bundle relay events; it only handles metadata for routing and TTL.
- Mobile clients keep E2EE identity and chat secrets in `expo-secure-store` and only cache decrypted plaintext in local in-memory session state for rendering.

## v2 protocol
- BRNR uses `double_ratchet_v2` for 1:1 chats with signed-prekey bootstrap and Double Ratchet message key evolution.
- The protocol provides per-message forward secrecy and post-compromise recovery through DH ratchets and chain advancement.
- v2 includes bounded skipped-message-key storage for out-of-order delivery and replay rejection.
- Current prekey bootstrap is signed-prekey only; one-time prekeys are deferred.

## Trust model
- BRNR uses TOFU (trust on first use) device identity pinning per chat/device.
- On first observation of a `deviceId`, its identity signing key is pinned.
- If the same `deviceId` later presents a different identity signing key, clients raise a non-blocking warning banner and rotate sender-key epoch locally.

## Known limitation
- Without out-of-band verification, first-contact MITM is still theoretically possible.
- TOFU + pinning prevents silent ongoing key swaps after the initial pin, but does not cryptographically prove the first observed identity was authentic.

## Panic wipe behavior
- Panic wipe clears server-side stored chat ciphertext/tombstone state (existing server behavior).
- Panic wipe also clears local per-chat E2EE secrets (`pins`, `sender state`, `received sender keys`) and in-memory plaintext caches on mobile.

## Metadata minimization v1 (length buckets)
- New clients send `plaintextLenBucket` (bucket upper bound) instead of exact `plaintextLen`.
- The server accepts both formats for backward compatibility and prefers storing bucket metadata when present.
- This reduces exact-length leakage in message envelopes and logs.
- Remaining leakage: ciphertext size is still observable and can correlate with message size; bucketed metadata does not fully hide within-bucket variation.
- Padding is intentionally disabled in this snapshot to avoid unsafe/ambiguous unpadding semantics without a protocol update.

## Associated data binding (v2)
- v2 ciphertext keys are bound to associated data including `chatId`, protocol version, sender participant handle, and optional client/message ids.
- This prevents valid ciphertexts from being replayed across chats or protocol versions.

## Push notification privacy (wake-only payload)
- BRNR push payloads are wake-only and contain only `type: "wake_v1"` and a per-device opaque `wakeToken`.
- BRNR does not include `chatId`, `messageId`, sender identifiers, message content, or message-length metadata in push payloads.
- Push providers can still observe delivery timing and the target push token at transport level.
- Residual metadata leakage: a specific device received a wake signal at time `T`; message details are fetched only after client reconnect/sync over authenticated channels.

## Residual exposures
- Server-visible metadata still includes sender device id, chat id, timing, and traffic volume.
- Multi-device and group SenderKey v2 distribution hardening is out of scope for this 1:1 rollout.

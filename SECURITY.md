# BRNR E2EE Security Notes

## What is protected
- Chat message bodies sent by updated clients are encrypted end-to-end using `sender_key_v1` and transmitted/stored as opaque ciphertext bundles (`MessageBodyType.E2EEv1`).
- The API acts as a blind relay for E2EE message bodies and keyshare events; it only handles metadata for routing and TTL.
- Mobile clients keep E2EE identity and chat secrets in `expo-secure-store` and only cache decrypted plaintext in local in-memory session state for rendering.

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

## Push notification privacy (wake-only payload)
- BRNR push payloads are wake-only and contain only `type: "wake_v1"` and a per-device opaque `wakeToken`.
- BRNR does not include `chatId`, `messageId`, sender identifiers, message content, or message-length metadata in push payloads.
- Push providers can still observe delivery timing and the target push token at transport level.
- Residual metadata leakage: a specific device received a wake signal at time `T`; message details are fetched only after client reconnect/sync over authenticated channels.

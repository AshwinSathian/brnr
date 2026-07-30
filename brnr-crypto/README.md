# @brnr/crypto

Shared end-to-end encryption implementation for BRNR — consumed unmodified by both
[`brnr-web`](../brnr-web/) and [`brnr-mobile`](../brnr-mobile/). Pure protocol code only:
no storage, no networking, no platform-specific PRNG seeding. Each client owns where
session state is persisted (IndexedDB/`sessionStorage` on web, `expo-secure-store` on
mobile) and calls into this package for the actual cryptography.

There is exactly one E2EE suite in BRNR — no version negotiation, no legacy fallback.

---

## Protocol

### 1. Handshake (X3DH-style)

`initializeAsInitiator` / `initializeAsResponderFromHandshake` in
[`doubleRatchet.ts`](src/doubleRatchet.ts) run a 3-DH exchange over each side's identity
key, ephemeral key, and signed prekey:

```
dh1 = DH(initiator_identity,  responder_signedPrekey)
dh2 = DH(initiator_ephemeral, responder_identity)
dh3 = DH(initiator_ephemeral, responder_signedPrekey)
```

When the responder still has a one-time prekey available, a fourth DH output is folded
in (`dh4 = DH(initiator_ephemeral, responder_otp)`), upgrading the handshake to 4-DH.
When the one-time-prekey pool is exhausted, the handshake degrades gracefully to 3-DH —
this never blocks or errors, it only changes which DH outputs feed the seed.

All DH outputs are concatenated and passed through `deriveSessionSeed` (HKDF-SHA256),
which then derives the initial root key and send chain key.

### 2. Double Ratchet

Every message advances a symmetric KDF chain (`kdfChain` — one HKDF derivation per
message, producing a fresh message key and the next chain key). Whenever the
conversation turns — a reply arrives on a new DH public key — `applyDhRatchet` performs
a fresh Diffie-Hellman step and re-derives both the root key and a new chain
(`kdfRoot`). This is what gives the protocol:

- **Forward secrecy** — a compromised message key cannot be used to recover earlier
  messages, because each chain step is one-way.
- **Post-compromise recovery** — even if a chain key is compromised, the next DH
  ratchet step mixes in fresh randomness the attacker didn't have.

Out-of-order delivery is handled by a bounded skipped-message-key store
(`MAX_SKIPPED_KEYS` / `MAX_SKIP_GAP`, both 256) — keys for messages that arrive out of
sequence are cached until consumed or evicted (oldest-first) once the store is full.

### 3. Key derivation

[`kdf.ts`](src/kdf.ts) is standard [RFC 5869](https://www.rfc-editor.org/rfc/rfc5869)
HKDF-SHA256 throughout (via `@noble/hashes`), not a hand-rolled construction. Domain
separation between derivations (root key, chain key, message key, associated-data
binding, session seed) is via the HKDF `info` parameter, not a hash-then-concat label.

### 4. Authenticated encryption + associated-data binding

Each message key is bound to the message's associated data — chat id, suite, sender
participant id, sender handle, and optional client/message ids — via a further HKDF
derivation (`bindMessageKey`) before being used with `nacl.secretbox`
(XSalsa20-Poly1305). This means a valid ciphertext can't be replayed into a different
chat or re-attributed to a different sender: the AEAD key itself depends on that
context, not just a `chatId` field the receiver has to remember to check.

The receiver must independently derive `senderParticipantId`/`senderHandle` from a
trusted source (the server-attested roster) rather than trusting the values embedded
in the incoming message's own claimed associated data — this package only provides the
binding primitive; each client's usage is responsible for supplying trusted values.

### 5. Real padding (metadata minimization)

[`padding.ts`](src/padding.ts) pads the UTF-8 plaintext up to its length-bucket upper
bound, prefixed with a 4-byte big-endian exact-length prefix, *before* encryption — so
two plaintexts in the same bucket produce identical-length ciphertext. Bucketing is
computed from UTF-8 byte length, not JS string `.length` (UTF-16 code units), so it
stays consistent for multi-byte characters and emoji. Which bucket a message falls
into is still observable — full length-hiding would require padding every message to
one fixed maximum size, which this package does not do.

### 6. Device bundle signing/verification

[`bundleVerification.ts`](src/bundleVerification.ts) is the single implementation used
by both clients *and* the server to sign and verify a device's prekey bundle
(`nacl.sign.detached`). The server verifies a bundle's signature with this same code
before persisting it, so a forged or malformed bundle is rejected at the earliest
point rather than relying on clients alone to catch it.

### 7. Safety numbers

[`safetyNumber.ts`](src/safetyNumber.ts) derives a 12-group, 5-digit-per-group safety
number from the two participants' order-sorted identity signing keys via
PBKDF2-HMAC-SHA256 (5000 iterations — a deliberately expensive stretch, not a single
fast hash a verifier could brute-force plausible near-matches against). Both clients
call this function directly, so two devices in the same conversation always see
byte-identical digit groups for out-of-band verification.

---

## What this package does *not* do

- **No trust decisions.** TOFU pinning, "block until re-verified" logic, and safety-
  number UI live in each client, not here — this package only provides the primitives
  (`verifyDeviceBundle`, `computeSafetyNumber`) that those decisions are built on.
- **No storage.** Serialized session state (`serializeState`/`deserializeState`) is a
  plain JSON string; where and how it's persisted is entirely up to the caller.
- **No independent security audit.** This implementation has not been reviewed by a
  third-party cryptography auditor. See [SECURITY.md](../SECURITY.md) for the full
  threat model and what's explicitly in/out of scope.

---

## Exports

See [`src/index.ts`](src/index.ts) for the full list. Grouped by module:

| Module | Exports |
|---|---|
| `constants` | `E2EE`, `E2EE_ERRORS`, `E2EE_STORAGE_KEYS` |
| `doubleRatchet` | `initializeAsInitiator`, `initializeAsResponderFromHandshake`, `encryptRatchetMessage`, `decryptRatchetMessage`, `serializeState`, `deserializeState`, `buildAssociatedData`, `DHPair`, `DoubleRatchetState` |
| `kdf` | `hkdfSha256` |
| `safetyNumber` | `computeSafetyNumber`, `formatSafetyNumber`, `SafetyNumberGroups` |
| `padding` | `padPlaintext`, `unpadPlaintext`, `plaintextByteLenBucket`, `PaddingError` |
| `bundleVerification` | `buildDeviceBundleSigningPayload`, `signDeviceBundlePayload`, `verifyDeviceBundle`, `isValidBundle`, `BundleVerificationResult` |
| `codec` | `bytesToB64`, `b64ToBytes`, `bytesToUtf8`, `utf8ToBytes`, `concatBytes` |

---

## Build & test

From the repo root:

```bash
npm -w @brnr/crypto run build       # tsc, outputs CJS + ESM to dist/
npm -w @brnr/crypto run typecheck   # tsc --noEmit
npm -w @brnr/crypto run test        # vitest — unit tests for every module above
```

The root `postinstall` script builds this package automatically after `npm install`.
Both `brnr-web` and `brnr-mobile` resolve `@brnr/crypto` to the compiled `dist/` output.

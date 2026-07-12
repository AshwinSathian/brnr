# RFC: E2EE & Chat Security Hardening
> Status: OPEN FOR REVIEW
> Scale: Epic
> Target start: 2026-07-14
> Created: 2026-07-12
> Author: Ashwin Sathian (ashwinsathyan19@gmail.com)
> Source: BRNR Chat & Encryption Engine — Security Audit (2026-07-12)

---

## 🎯 Goals

Close every finding from the 2026-07-12 E2EE audit (5 Critical, 5 High, 5 Medium, 4 Low — 19 total)
and leave BRNR with an end-to-end encryption engine that:

1. Cannot be silently downgraded or MITM'd on **either** client (today only mobile verifies peer key
   material — web does not, at all).
2. Derives its keys with a standard, reviewable KDF (HKDF-SHA256) instead of a hand-rolled hash
   construction.
3. Provides Signal-grade forward secrecy at handshake time (one-time prekeys), not just after the
   first ratchet turn.
4. Gives users a safety-verification ceremony that is (a) cryptographically strong enough to trust
   and (b) produces the *same* value on web and mobile for the same conversation.
5. Doesn't leak more to the server than it has to (real padding, not metadata-only bucketing).
6. Has exactly one implementation of the protocol, not two independently-maintained copies that can
   (and did — see Finding H‑2) silently diverge.

**Definition of done, 3 months out:** a security researcher repeating this audit against BRNR's
`main` branch finds zero Critical or High findings, and the remaining Medium/Low items are either
closed or have an explicit, dated acceptance decision recorded in this document.

## 📘 Background

BRNR ships a custom Double Ratchet + X3DH-style protocol (`E2eeSuite.DoubleRatchetV2`) independently
implemented in `brnr-web/src/crypto/` and `brnr-mobile/src/crypto/e2ee/`, relayed through a NestJS
WebSocket gateway (`brnr-api/src/chat/chat.gateway.ts`) that never sees plaintext. The 2026-07-12
audit reviewed this stack end to end (contracts, both clients, gateway, message store, auth) and
found the ratchet mechanics themselves are implemented correctly, but the surrounding trust
machinery has a critical gap on web, the shared KDF is non-standard, the handshake is missing
one-time prekeys, and several "defense in depth" checks (safety numbers, AD integrity) don't
actually defend anything as written.

Full findings register: see the audit artifact referenced in the originating conversation. Every
finding ID (`C‑1`…`C‑5`, `H‑1`…`H‑5`, `M‑1`…`M‑5`, `L‑1`…`L‑4`) is carried through unchanged in this
plan so the two documents stay cross-referenceable.

This RFC is the execution plan for that audit. It does not re-derive the findings; it turns them
into phased, file-level engineering work with acceptance criteria.

## 🔭 Non-Goals

- **Group chats / multi-party E2EE.** BRNR is 1:1 by design (`chat.gateway.ts` hard-caps a room at
  two distinct `userId`s). This plan does not add a group ratchet.
- **Migrating to `libsignal-client` or any full protocol rewrite.** Evaluated and rejected — see
  Alternatives Considered.
- **Running the external cryptographic audit itself (L‑4).** This plan commissions it as a Phase 5
  deliverable; vendor selection, contracting, and remediation of *its* findings are follow-up work.
- **Multi-device key sync or encrypted backup.** Identity/session keys remain per-device, generated
  locally, never escrowed — unchanged by this plan.
- **Server-side content moderation or message scanning.** Out of scope and contrary to the point of
  E2EE; `chat:report_concern` remains the only abuse-handling mechanism.
- **Rewriting the ephemerality engine** (panic wipe, TTL storage, burn-after-reading). That subsystem
  passed audit; only two narrow findings against it (L‑1 device revocation, L‑3 confirm UX intent)
  are in scope here.

## 🏗 Architecture

### Current State

```
brnr-web/src/crypto/{doubleRatchet,kdf,safetyCode}.ts     ── independent copy #1
brnr-mobile/src/crypto/e2ee/{index,v2/*}.ts                ── independent copy #2
                    │                                    │
                    └──────────── both relay through ────┘
                                        │
                         brnr-api chat.gateway.ts (blind relay)
                         + prekey-bundle.repo.ts (Redis, 30 min TTL)
```

Two copies of ~460 lines of ratchet/KDF logic, hand-maintained in parallel, is not incidental to the
findings — it's a contributing cause. H‑2 (incompatible safety-number formats) and H‑5 (tautological
AD check, present *identically* on both platforms) are exactly the class of bug that duplication
produces: a fix applied to one copy and not the other.

### Target State

```
                       ┌─────────────────────────────┐
                       │   @brnr/crypto  (new pkg)   │
                       │  doubleRatchet.ts  (pure)   │
                       │  kdf.ts        (HKDF-SHA256)│
                       │  safetyNumber.ts (shared)   │
                       │  padding.ts                 │
                       └──────────────┬──────────────┘
                     imported by both clients, no I/O
              ┌─────────────────────┴─────────────────────┐
   brnr-web/src/crypto/webE2ee.ts          brnr-mobile/src/crypto/e2ee/index.ts
   (sessionStorage adapter,                (SecureStore adapter,
    bundle verification gate,               bundle verification gate — already
    NEW: TOFU pinning)                      has this, gets legacy-downgrade fix)
                     │                                       │
                     └──────────────────┬────────────────────┘
                                         │
                         brnr-api chat.gateway.ts (blind relay,
                         + server-side signature sanity check)
                         + prekey-bundle.repo.ts (existing)
                         + one-time-prekey.repo.ts (NEW, Redis)
```

`@brnr/crypto` contains **only** pure protocol logic — no `sessionStorage`, no `SecureStore`, no
network calls. Each platform supplies a thin storage/PRNG adapter. This is the same shape
`@brnr/contracts` already proves works across web (Vite) and mobile (Expo/Metro) today, so the
workspace/bundler risk is bounded (see Risk R3).

### Component Inventory

| Component | New / Modified | Area | Notes |
|---|---|---|---|
| `@brnr/crypto` package | **New** | Shared | `doubleRatchet.ts`, `kdf.ts`, `safetyNumber.ts`, `padding.ts`, `version.ts` |
| `brnr-web/src/crypto/webE2ee.ts` | Modified | Web | becomes a thin adapter; adds verification gate + TOFU pin store |
| `brnr-web/src/crypto/{doubleRatchet,kdf,safetyCode}.ts` | **Deleted** | Web | superseded by `@brnr/crypto` |
| `brnr-mobile/src/crypto/e2ee/index.ts` | Modified | Mobile | drop `verifyLegacyBundleSignature` fallback |
| `brnr-mobile/src/crypto/e2ee/v2/*.ts` | **Deleted** | Mobile | superseded by `@brnr/crypto` |
| `brnr-api/src/chat/prekey-bundle.repo.ts` | Modified | API | add signature sanity check on `upsert` |
| `brnr-api/src/chat/one-time-prekey.repo.ts` | **New** | API | OPK pool storage, atomic consume |
| `brnr-api/src/chat/chat.gateway.ts` | Modified | API | new `PrekeyBundlePublish`-adjacent OTP event, extended response, tightened DTO |
| `brnr-api/src/main.ts` | Modified | API | `helmet()` + CSP |
| `brnr-web/serve.json` | **New** | Web infra | CSP + security headers for the `serve` static host |
| `brnr-contracts/src/ws/chat.types.ts` | Modified | Contracts | v3 protocol types, OTP payloads, capability flags |
| `brnr-api/src/metrics/metrics.service.ts` | Modified | API | new counters (see Operations) |
| `brnr-api/src/devices/*` | Modified | API | device revocation endpoint (L‑1) |

### Data Flow — Handshake, Target State

```
Initiator (A)                         Server (relay only)                Responder (B)
  │  chat:prekey_bundle_request  ───────────────▶ │
  │                                                │ ── pops 1 unused OTP for B (atomic,
  │                                                │    deletes it from the pool)
  │  ◀────────── chat:prekey_bundle_response ───── │  { bundle, otpPubKeyB64?, otpKeyId? }
  │
  │  isValidBundle(bundle)?  NO  ──▶ reject, surface error to user (C‑1 fix)
  │  isValidBundle(bundle)?  YES ─▶ pin-or-warn(bundle) (C‑2 fix)
  │
  │  dh1 = IK_A × SPK_B
  │  dh2 = EK_A × IK_B
  │  dh3 = EK_A × SPK_B
  │  dh4 = EK_A × OTP_B          (only if otpPubKeyB64 present — C‑4)
  │  seed = HKDF(dh1‖dh2‖dh3[‖dh4])     (C‑3: HKDF replaces labeledHash)
  │
  │  chat:send_message  { handshake, header, ciphertext(padded to bucket) } ───────────▶ │
  │                                                                         B verifies bundle it
  │                                                                         already published,
  │                                                                         derives same seed,
  │                                                                         strips padding
```

### API Design (new / changed wire surface)

- **Protocol version bump**: `E2eeProtocolVersion.V3` / `E2eeSuite.DoubleRatchetV3`, alongside the
  existing V2 constants (kept, not deleted, during the deprecation window — see Risk R1).
- **Capability negotiation**: `DeviceBundleCapabilities` gains `supportsE2EEv3?: boolean`. A client
  only attempts a v3 handshake if the peer's bundle advertises it; otherwise it falls back to the
  existing v2 code path unchanged.
- **New WS event** `ChatEvents.OneTimePrekeysPublish` (`"chat:one_time_prekeys_publish"`):
  client → server, payload `{ v: 3, chatId, participantId, otpPubKeysB64: string[] }` (batch upload,
  default batch size 20 — see Open Question 2).
- **Extended** `PrekeyBundleResponsePayloadV2` → `V3`: adds `otpPubKeyB64?: string`,
  `otpKeyId?: string`, `remainingOtpCount: number` (always present, even 0 — lets the requester's
  client know its own visibility into peer pool health for metrics only; does not gate client
  behavior).
- **Server-side signature sanity check** added to `PrekeyBundlePublishDto` handling (M‑1): reject
  (not silently drop) bundles whose `signedPrekeySigB64` doesn't verify against
  `identitySignPkB64`, before they ever reach `PrekeyBundleRepo.upsert`.

## 🔀 Alternatives Considered

| Option | Description | Pros | Cons | Verdict |
|---|---|---|---|---|
| **Patch C‑1 only, ship** | Fix just the web verification bug, leave KDF/OPK/safety-number/AD findings as accepted risk | Fastest possible fix; lowest regression risk | Leaves 18 of 19 findings open; doesn't meet the "toughest standards" bar; H‑2-style duplication bugs will recur | Rejected — user explicitly asked for full remediation |
| **Adopt `libsignal-client`, rewrite protocol** | Replace the custom implementation wholesale with Signal's own library | Battle-tested, externally audited already, removes nearly every finding at once | No maintained browser build that isn't a heavy WASM blob; RN bindings require native modules, which conflicts with the current Expo-managed workflow (`expo-secure-store`/`expo-crypto`); wire-format incompatible with the live v2 protocol, forcing a hard cutover with no ephemeral-session migration path; scope is a rewrite, not a hardening pass | Rejected for this cycle — logged as a long-term option if the team ever needs capabilities beyond what a hardened custom implementation can support |
| **Fix findings per-platform, no shared package** | Apply each fix twice, once per client, as today's structure requires | Smaller diff; no new workspace package/build wiring | Perpetuates the exact duplication that caused H‑2 and H‑5; next fix to only one platform reproduces the same bug class | Rejected — extraction costs ~2–3 extra days for a durable fix to the root cause |
| **Shared `@brnr/crypto` package (chosen)** | Extract pure protocol logic into one workspace package both clients import | Single source of truth; mechanically fixes H‑2 and prevents H‑5-class recurrence; models the already-proven `@brnr/contracts` cross-platform pattern | Slightly more upfront work; new package to keep in CI/build pipeline | **Chosen** |

## ⚖️ Tradeoffs

- **Deprecation window for v2**: keeping the legacy KDF/handshake code alive for a transition period
  (Risk R1) means the "hand-rolled KDF" finding (C‑3) is not fully closed the instant v3 ships — it's
  closed when v2 is removed, on a dated follow-up. This is accepted because a hard cutover would break
  any session mid-handshake during a rolling deploy.
- **One-time prekey pools add server-side state** (`one-time-prekey.repo.ts`, Redis) that didn't exist
  before — a small increase in server complexity and attack surface (rate-limited, TTL-bound,
  consistent with how `PrekeyBundleRepo` already works) in exchange for the single highest-leverage
  forward-secrecy improvement available (C‑4).
- **Blocking identity-changed UX (C‑2)** trades a small amount of friction (a user must explicitly
  acknowledge a changed safety number) for closing a silent MITM path. This tradeoff only makes sense
  if identity is meaningfully persistent — see Open Question 1, which blocks Phase 1.

## 😱 Risks

| Risk | Likelihood | Impact | Score | Mitigation | Owner |
|---|---|---|---|---|---|
| **R1** — v2→v3 protocol bump breaks in-flight sessions between an old and a new client during rollout | High | Medium | 6 — Priority | Capability-flag negotiation with automatic v2 fallback (not a hard cutover); keep v2 code path alive for a defined deprecation window (Open Question 3); monitor v2-fallback rate via new metrics before removing legacy code | Phase 2 lead |
| **R2** — OTP pool exhaustion under connection churn silently degrades a device back to 3‑DH with no user-visible signal | Medium | Medium | 4 — Mitigate | Server reports `remainingOtpCount` on every response so clients replenish proactively; existing `PrekeyBundleRequest` rate limit (10/30s) bounds drain rate; log + metric every bundle issued *without* an OTP so degradation is observable, not silent | Phase 3 lead |
| **R3** — New `@brnr/crypto` workspace package breaks Metro (Expo) or Vite resolution / CI build | Medium | Medium | 4 — Mitigate | Model the package directly on `@brnr/contracts`, which mobile already resolves successfully today; validate with a trivial export consumed by both platforms *before* porting real crypto logic into it | Phase 2 lead |
| **R4** — Blocking identity-changed UX (C‑2) false-positives constantly, because web identity today regenerates on every new `sessionStorage` (i.e., every new tab) — see `getOrCreateIdentity()` in `webE2ee.ts` | High | High | **9 — Blocker** | Must be resolved *before* Phase 1 implementation starts — see Open Question 1. Not an implementation detail; it changes whether C‑2's pinning scope is "across app restarts" or "within one open chat session" | EM / product, before Phase 1 |
| **R5** — External audit (L‑4) surfaces additional findings after Phase 5 ships | Medium | Low | 2 — Note | Expected and healthy; budget a Phase 6 remediation slot informally, don't treat this plan as the final word on the protocol | Post-Phase-5 |

## 🔗 Dependencies

- **Internal**: `@brnr/contracts` build pipeline (`turbo.json`, npm workspaces) — the new
  `@brnr/crypto` package is wired the same way. `brnr-api`'s `RedisService` — `one-time-prekey.repo.ts`
  is modeled directly on the existing `PrekeyBundleRepo` pattern. Existing `MetricsService`
  (`prom-client`) for new counters.
- **External**: `@noble/hashes` (new dependency, all three of `brnr-web`, `brnr-mobile`,
  `brnr-crypto`) for HKDF-SHA256 and SHA-256 primitives that `tweetnacl` doesn't provide — verify
  current audit status and license (MIT, previously Cure53-reviewed) before pinning a version.
  `helmet` (new dependency, `brnr-api`) for security headers.
- **Blocked by**: Phase 3 (OTP) and the padding portion of Phase 4 both require the v3 envelope/
  capability-negotiation scaffold from Phase 2 — they cannot start before Phase 2's exit criteria are
  met. Phase 1 has no blockers other than Open Question 1 (R4) and can start immediately once that's
  answered.
- **Product/decision dependencies**: Open Questions 1, 2, 3, 4 below all have a named owner outside
  pure engineering execution and gate specific phases.

## 📅 Phases & Milestones

### Phase 1: Web Trust Verification & Defense-in-Depth (~1w)
**Goal**: Close the silent-MITM hole on web and add the missing defense-in-depth layer, without
touching the wire protocol.
**Deliverable**: Web client rejects unverified peer key material and warns on identity change,
exactly as mobile already does; both API and web serve real security headers.
**Tasks**:
- [ ] Port `verifyDeviceBundle` / `isValidBundle` from `brnr-mobile/src/crypto/e2ee/index.ts` into
  `brnr-web/src/crypto/webE2ee.ts`, called before any field of a fetched `DeviceKeyBundleV1` is read
  — AC: a unit test that feeds `tryEncryptOutgoing`/`tryDecryptIncoming` a bundle with a tampered
  `signedPrekeyBoxPkB64` and asserts the function returns `null` / throws, never derives a session.
- [ ] Port a TOFU pin store (`pinOrWarnDevice` equivalent) to web, keyed per `chatId`+`participantId`,
  resolved per Open Question 1 — AC: a second `PrekeyBundleResponse` for the same participant with a
  different `identitySignPkB64`/`identityBoxPkB64` produces a blocking UI state (per Open Question 4),
  verified by a Playwright test extending `brnr-web/tests/e2e/05-chat-page.spec.ts`.
- [ ] Drop `verifyLegacyBundleSignature` fallback in `brnr-mobile/src/crypto/e2ee/index.ts` — AC:
  `verifyDeviceBundle` only accepts `V1_1`-signed bundles; existing unit tests updated to assert a
  legacy-only-signed bundle is rejected.
- [ ] Tighten `brnr-api/src/chat/dto.ts` `DeviceKeyBundleDto.bundleSigPayloadV` from optional to
  required, `@IsIn([E2eeDeviceBundleSigPayloadVersion.V1_1])` only — AC:
  `PrekeyBundlePublishDto` validation rejects a payload omitting `bundleSigPayloadV` with 400/`BAD_PAYLOAD`.
- [ ] Add `helmet()` to `brnr-api/src/main.ts` with a CSP (`script-src 'self'`, no
  `unsafe-inline`/`unsafe-eval`, `connect-src` scoped to the configured `ALLOWED_ORIGIN`/WS origin) —
  AC: `curl -I` against the deployed API shows `Content-Security-Policy`, `X-Content-Type-Options`,
  and `X-Frame-Options` headers.
- [ ] Add `brnr-web/serve.json` (consumed by the `serve` binary in `ecosystem.config.cjs`) with
  equivalent CSP/security headers for the static SPA — AC: `curl -I` against
  `https://brnr.ashwinsathian.com` shows the same header set; zero CSP violations in the browser
  console across the existing Playwright suite.
**Exit criteria**: `nacl.sign.detached.verify` is called on every peer bundle before use, on both
platforms, with no legacy-signature fallback remaining; both origins serve a CSP. Open Question 1 is
answered and recorded before this phase's pinning tasks are merged.

### Phase 2: Shared Crypto Core & HKDF Migration (~1.5w)
**Goal**: Eliminate the duplicated-implementation risk and replace the hand-rolled KDF, behind a
negotiated protocol version so existing v2 sessions keep working during rollout.
**Deliverable**: `@brnr/crypto` package published in the workspace; both clients consume it for all
new sessions; v2 remains available as a fallback.
**Tasks**:
- [ ] Scaffold `brnr-crypto` as a new npm workspace package, `package.json`/`tsconfig.json`/
  `turbo.json` entry modeled on `@brnr/contracts` — AC: a trivial exported function is importable
  from both `brnr-web` and `brnr-mobile` and passes `npm run build` / Metro bundling for each.
- [ ] Add `@noble/hashes` dependency; implement `kdf.ts` using HKDF-SHA256 (RFC 5869) in place of
  `labeledHash` — AC: unit tests pass against the 3 published RFC 5869 test vectors for HKDF-SHA256.
- [ ] Port `doubleRatchet.ts` state machine into `@brnr/crypto`, updated to call the new KDF, gated
  behind `E2eeSuite.DoubleRatchetV3` — AC: the existing `brnr-mobile/src/crypto/e2ee/v2/doubleRatchet.test.ts`
  suite (out-of-order delivery, skipped-key eviction, DH ratchet turn) passes unmodified against the
  new implementation, plus a new replay-rejection test.
- [ ] Add `capabilities.supportsE2EEv3` to `DeviceKeyBundleV1` in `brnr-contracts`; both clients
  advertise it once they ship the v3 code path — AC: a bundle without the flag causes the peer to use
  the existing v2 path unchanged (integration test with one v3-capable and one v2-only simulated client).
- [ ] Migrate `brnr-web/src/crypto/webE2ee.ts` and `brnr-mobile/src/crypto/e2ee/index.ts` to import
  `@brnr/crypto` for protocol logic, keeping only storage/PRNG adapters locally; delete
  `brnr-web/src/crypto/{doubleRatchet,kdf}.ts` and `brnr-mobile/src/crypto/e2ee/v2/{doubleRatchet,kdf}.ts`
  — AC: `git grep` for `labeledHash` returns zero results outside `@brnr/crypto`'s git history.
- [ ] Add v3 rollout metric (`e2ee_session_version_total{version="v2"|"v3"}`) to
  `brnr-api/src/metrics/metrics.service.ts`, incremented from handshake-observed protocol version —
  AC: metric visible on `/metrics` and in the existing Grafana provisioning
  (`observability/grafana/provisioning`).
**Exit criteria**: New sessions between two v3-capable clients use HKDF and the shared package; a
v3-capable client talking to a v2-only client still completes a working (v2) session; zero duplicated
ratchet/KDF source files remain.

### Phase 3: One-Time Prekeys — True 4-DH X3DH (~1w)
**Goal**: Close the forward-secrecy gap from Finding C‑4 by adding one-time prekeys to the v3 handshake.
**Deliverable**: Every v3 handshake consumes a single-use prekey when available; SPK compromise no
longer decrypts more than one session's worth of traffic.
**Tasks**:
- [ ] Add `OneTimePrekeysPublishPayloadV3` to `brnr-contracts/src/ws/chat.types.ts` and
  `ChatEvents.OneTimePrekeysPublish`; extend `PrekeyBundleResponsePayloadV2` → `V3` with
  `otpPubKeyB64?`, `otpKeyId?`, `remainingOtpCount` — AC: contracts package builds, both clients typecheck.
- [ ] Add `brnr-api/src/chat/one-time-prekey.repo.ts` (Redis-backed, modeled on
  `PrekeyBundleRepo`/`prekeyKey`) storing a per-`(chatId, participantId)` pool with atomic pop
  (Redis `MULTI`/Lua, not read-then-delete) and TTL matching `PREKEY_TTL_SEC` — AC: a concurrency
  test firing 20 simultaneous `PrekeyBundleRequest`s for the same target never issues the same
  `otpKeyId` twice.
- [ ] Wire `chat.gateway.ts`'s `onPrekeyBundleRequest` to pop one OTP (if any remain) and include it
  in the response, alongside `remainingOtpCount` — AC: response includes `otpPubKeyB64` when the pool
  is non-empty and omits it (with `remainingOtpCount: 0`) when exhausted, never errors.
- [ ] Client: generate a batch of 20 one-time X25519 keypairs at session bootstrap and on
  `ChatEvents.ParticipantJoined`; replenish when peer-reported (own) `remainingOtpCount` observed via
  telemetry falls below 5 — AC: unit test asserts a fresh batch publish after simulated consumption
  crosses the watermark.
- [ ] Extend `initializeAsInitiator`/`initializeAsResponderFromHandshake` in `@brnr/crypto` to compute
  `dh4 = EK_A × OTP_B` when an OTP is present, folding it into `deriveSessionSeed`; gracefully proceed
  with 3‑DH (existing behavior) when absent, logging a `metrics.opkMissingTotal` increment — AC: both
  code paths covered by dedicated unit tests asserting the correct number of DH outputs feed the KDF.
**Exit criteria**: A v3 handshake between two clients with healthy OTP pools always uses 4‑DH;
exhaustion degrades gracefully and observably (metric fires), never silently or by error.

### Phase 4: Metadata Minimization & Verification UX (~1w)
**Goal**: Make the safety-verification ceremony trustworthy and comparable across platforms, make
padding real, and make the AD check an actual check.
**Deliverable**: Web and mobile show identical safety codes for the same conversation; ciphertext no
longer reveals exact plaintext length; AD tampering is independently detected, not just incidentally
prevented.
**Tasks**:
- [ ] Implement `safetyNumber.ts` in `@brnr/crypto`: iterated HKDF/PBKDF-style derivation (≥ 5,000
  rounds) over `sorted(identitySignPkA, identitySignPkB)`, canonical output = 12 groups of 5 decimal
  digits (Signal-style) — AC: unit test asserts identical output regardless of input order (A,B) vs (B,A).
- [ ] Replace `brnr-web/src/crypto/safetyCode.ts` and `brnr-mobile`'s `computeSafetyNumber` with calls
  into the shared function; web may render an optional emoji mnemonic *derived from* the same digit
  groups (decoration only, not the compared value) — AC: a Playwright + Detox (or manual, if Detox
  isn't wired) cross-platform test pairs a web session and a mobile session in one chat and asserts
  the displayed digit groups are byte-identical strings.
- [ ] Implement `padding.ts`: pad UTF-8 plaintext to its `plaintextLenBucket` upper bound with a
  4-byte big-endian length prefix before `secretbox`; strip on decrypt — gated behind the v3 suite so
  v2 wire format is untouched — AC: for 20 plaintexts spanning every bucket boundary, ciphertext
  length is identical for all plaintexts sharing a bucket.
- [ ] Fix the tautological AD check (H‑5): build `expectedAssociatedData` in both
  `tryDecryptIncoming`/`tryDecryptIncomingV2` from locally-trusted state (own `chatId`, the peer
  `participantId` the session lookup already resolved) instead of from the incoming message's own
  `associatedData` — AC: new regression test that tampers `associatedData.senderParticipantId` on an
  otherwise-valid message in transit and asserts decryption now fails *at the AD-comparison step*
  (assert via a distinguishable error code, not just any thrown error).
- [ ] Remove the hardcoded `senderHandle: "web"` literal (L‑2) as part of the same AD rework — AC:
  `senderHandle` field removed from `E2eeAssociatedDataV2` or repurposed with an actual invariant;
  `git grep '"web"'` in `webE2ee.ts` returns nothing crypto-related.
- [ ] Stop sending `plaintextLen` (exact) in `SendMessagePayload` once padding ships — AC:
  `useChatSession.ts sendMessage` no longer sets `plaintextLen`; `SendMessageDto.plaintextLen` field
  removed from the contract.
**Exit criteria**: Safety codes match across platforms in manual cross-testing; ciphertext length no
longer correlates 1:1 with exact plaintext length within a bucket; the AD tamper-test added above is
red on the pre-fix code and green after.

### Phase 5: Server Hardening, Revocation & Audit Readiness (~1w)
**Goal**: Close the remaining Medium/Low findings and put BRNR in a state ready for external review.
**Deliverable**: Server rejects malformed key material early; skip-window constants are consistent;
a device-revocation path exists; an external audit is commissioned.
**Tasks**:
- [ ] Add signature sanity-check to `PrekeyBundleRepo.upsert` call site in `chat.gateway.ts`'s
  `onPrekeyBundlePublish` (M‑1) — AC: a bundle with an invalid signature is rejected with `BAD_PAYLOAD`
  before reaching Redis, verified by a `chat.gateway.spec.ts` test.
- [ ] Align `E2EE_V2.MAX_SKIP_GAP` down to equal `MAX_SKIPPED_KEYS` (256) in `@brnr/crypto/constants.ts`
  (M‑5) — AC: a message with `messageNumber` jumped 300 ahead is rejected with `SkipWindowExceeded`
  instead of computing and discarding 44 wasted chain hashes.
- [ ] Add a device-revocation endpoint under `brnr-api/src/devices/` (L‑1): authenticated user can
  invalidate a specific `deviceId`'s standing, causing subsequent `ClientHello`s from that device to
  be rejected — AC: an integration test registers two devices, revokes one, asserts its next
  `ClientHello` receives `DEVICE_NOT_REGISTERED` even though it was previously registered.
- [ ] Resolve Open Question 5 (panic-wipe UX intent, L‑3) with product and either document the
  current unilateral-wipe behavior as intentional in `SECURITY.md`, or implement a confirmation step
  — AC: `SECURITY.md` states the decision explicitly; no code change required if "intentional" is confirmed.
- [ ] Commission the external cryptographic audit (L‑4): scope document referencing this RFC and the
  original findings, vendor shortlist — AC: a signed engagement letter or equivalent exists; this task
  is complete when the audit is *commissioned*, not when it *completes*.
**Exit criteria**: All 19 audit findings are either closed (code merged + AC met) or have a dated,
recorded acceptance decision in this document's Open Questions log. External audit is under contract.

## 🧪 Testing Strategy

- **Unit / component tests**: HKDF against RFC 5869 known-answer vectors; full Double Ratchet state
  machine (out-of-order delivery, DH ratchet turn, skipped-key LRU eviction at the 256 boundary,
  rejection of a replayed already-consumed message number); OTP pool concurrency (no double-issue
  under simultaneous requests); safety-number order-independence and cross-platform byte-identity;
  padding produces bucket-uniform ciphertext length; AD-tamper detection (the regression test that
  currently doesn't exist — see Phase 4).
- **Integration tests**: full v3 X3DH handshake + first N ratchet messages between two simulated
  clients, both with and without an available OTP; `brnr-api` e2e (`test/app.e2e-spec.ts` pattern)
  covering publish → request → consume → exhaustion-fallback for one-time prekeys; mixed v2/v3 peer
  handshake falls back correctly (Phase 2 exit criterion, tested explicitly, not just asserted).
- **Manual verification**: pair a live web session with a live mobile session in one chat, confirm
  identical safety-number digit groups on screen; inspect deployed response headers
  (`curl -I` against both `brnr-api.ashwinsathian.com` and `brnr.ashwinsathian.com`) for the new CSP;
  browser devtools console shows zero CSP violations while exercising the full Playwright flow manually.
- **Regression check**: `brnr-web` vitest suite (`kdf`/`doubleRatchet`/`safetyCode` tests get 1:1
  successor coverage in `@brnr/crypto` before their source files are deleted); `brnr-mobile`
  `doubleRatchet.test.ts` superseded by the shared suite; `brnr-web` Playwright e2e
  (`tests/e2e/05-chat-page.spec.ts`, `08-e2e-flows.spec.ts`) green after the v3 cutover;
  `brnr-api` `chat.gateway.spec.ts` and `message-store.service.spec.ts` green throughout.

## ⚙️ Operations

- **Observability**: new Prometheus counters in `metrics.service.ts` —
  `e2ee_session_version_total{version}` (v2 vs v3 adoption), `e2ee_opk_missing_total` (bundle issued
  without an OTP), `e2ee_bundle_verify_failed_total` (new — currently unmeasured because web never
  even checked), `e2ee_identity_pin_mismatch_total`.
- **Alerts**: page/notify if `e2ee_bundle_verify_failed_total` exceeds a low baseline rate sustained
  over 10 minutes (a spike can indicate an active MITM attempt, not just noise — this signal literally
  did not exist before this plan, since nothing was verifying anything on web); notify on sustained
  `e2ee_opk_missing_total` growth (replenishment falling behind demand).
- **Runbook**: document the v2→v3 deprecation timeline, the fallback trigger conditions, and the
  rollback lever (a config flag to force-disable v3 negotiation server-side if rollout misbehaves) in
  `DEVELOPMENT.md`.
- **On-call implications**: a new benign-looking failure mode — "peer stuck on legacy v2, can't get an
  OTP-backed session" — must be documented so it isn't mistaken for an incident during the deprecation window.

## ❓ Open Questions

- [ ] **OQ1** — Is web identity meant to persist across sessions/tabs, or is per-tab regeneration
  (current `getOrCreateIdentity()` behavior) intentional? This determines whether C‑2's TOFU pinning
  is meaningful across app restarts or only within one open chat. **Blocks Phase 1.**
  Owner: EM/product, target: before Phase 1 starts.
- [ ] **OQ2** — One-time prekey batch size (proposed: 20) and replenishment low-watermark (proposed:
  5) — confirm against expected reconnect/session-churn patterns. Owner: eng lead, target: Phase 3 kickoff.
- [ ] **OQ3** — Length of the v2→v3 deprecation window before legacy code is deleted (proposed: 2
  weeks after v3 reaches 100% of active clients, measured via the new
  `e2ee_session_version_total` metric). No version-gating/minimum-supported-version mechanism exists
  in `chat.gateway.ts` today, so this is a soft, metric-driven deprecation, not an enforced one — note
  that gap explicitly if it needs to become a hard cutover later. Owner: EM, target: before Phase 2 ships.
- [ ] **OQ4** — Should a detected identity change (C‑2) block sending until acknowledged, or only show
  a persistent (non-blocking) banner? Signal blocks; a lighter-touch option exists and may fit BRNR's
  "burner chat" product tone better. Owner: product, target: before Phase 1's pinning tasks are implemented.
- [ ] **OQ5** — Confirm panic-wipe's unilateral, no-confirmation behavior (L‑3) is intentional product
  design, not an oversight. Owner: product, target: Phase 5.
- [ ] **OQ6** — External audit vendor selection and budget (L‑4). Owner: project owner, target: after Phase 5.

## 🗂 Appendix

- Originating audit: BRNR Chat & Encryption Engine Security Audit, 2026-07-12 (adversarial source
  review, no live exploitation performed). Finding IDs referenced throughout this document map 1:1
  to that audit.
- Reference implementation for bundle verification / TOFU pinning to port in Phase 1:
  `brnr-mobile/src/crypto/e2ee/index.ts` (`verifyDeviceBundle`, `isValidBundle`, `pinOrWarnDevice`).
- Reference implementation for the OTP repo pattern to model in Phase 3:
  `brnr-api/src/chat/prekey-bundle.repo.ts`.
- RFC 5869 (HKDF) — normative reference for Phase 2's `kdf.ts`.

# External Cryptographic Audit — Scope Document (OQ6, L-4)

> Status: DRAFT — scope prepared, vendor not yet engaged
> Owner: project owner (business/procurement decision — outside engineering scope)
> Source: BRNR Chat & Encryption Engine Security Audit (2026-07-12) and the resulting
> E2EE & Chat Security Hardening RFC (remediation completed 2026-07-13)

## Purpose

Commission an independent, external cryptographic review of BRNR's end-to-end encryption engine
after the 2026-07-12 audit's findings (5 Critical, 5 High, 5 Medium, 4 Low) were remediated. This
scope document is the artifact needed to solicit vendor quotes; it does not itself constitute an
engagement.

## In scope

- `@brnr/crypto` — the shared Double Ratchet + X3DH-style implementation (`doubleRatchet.ts`,
  `kdf.ts`, `safetyNumber.ts`, `padding.ts`, `bundleVerification.ts`) consumed by both clients.
- Handshake design: 3-DH / 4-DH X3DH bootstrap, one-time-prekey pool lifecycle
  (`brnr-api/src/chat/one-time-prekey.repo.ts`), signed-prekey rotation.
- Trust establishment: device-bundle signing/verification, TOFU pinning and the blocking
  identity-change ceremony (web: `brnr-web/src/crypto/webE2ee.ts`; mobile:
  `brnr-mobile/src/crypto/e2ee/`).
- Associated-data binding and its role in message-key derivation
  (`deriveBoundMessageKey`/`canonicalizeAssociatedData`).
- Padding/metadata-minimization scheme (`padding.ts`) and safety-number derivation
  (`safetyNumber.ts`, PBKDF2-HMAC-SHA256, 5000 iterations).
- Server-side trust boundary: `brnr-api/src/chat/chat.gateway.ts`'s prekey-bundle
  publish/request/response handling, signature sanity-checking, and its role as a blind relay
  (confirm no plaintext or key material is ever observable server-side).
- Device revocation (`brnr-api/src/devices/`) and its interaction with `chat.gateway.ts`'s
  ClientHello device-registration check.

## Out of scope

- Group chats / multi-party E2EE (BRNR is 1:1 by design).
- General application security (auth, rate limiting, infra) — covered separately by
  `/code-review security-review`-style internal review, not this engagement.
- Non-cryptographic UX review.

## Deliverables expected from the vendor

1. Written findings report, categorized by severity, cross-referenced to the specific file/function.
2. Confirmation (or refutation) that the 2026-07-12 audit's 19 findings are fully closed.
3. Any new findings from independent review, with proposed remediations.
4. A statement on whether BRNR's protocol choices (custom Double Ratchet vs. an established library)
   remain appropriate given the current implementation's maturity.

## Reference material for the vendor

- This repository, `main` branch, as of the RFC's completion (2026-07-13).
- `SECURITY.md` — current security posture, trust model, and the dated decision log for every open
  question the original audit raised.
- The original audit findings register and the RFC that scoped remediation work (both referenced
  from `SECURITY.md`; the RFC document itself was removed from the repo after execution per the
  project owner's request — this scope document and `SECURITY.md`'s decision log are the durable
  record of what was found and fixed).

## Next steps (owner action required)

- [ ] Shortlist 2–3 vendors with published Signal-protocol-adjacent audit experience.
- [ ] Request quotes against this scope.
- [ ] Execute an engagement letter / SOW.
- [ ] Track remediation of any findings from the engagement as a follow-up cycle.

This task (L-4/OQ6) is considered *scoped* as of 2026-07-13. It is complete when an engagement is
signed, not when this document is written — update the status line above once a vendor is engaged.

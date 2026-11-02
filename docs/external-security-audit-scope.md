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

## In scope (updated 2026-10-22 for E2EE protocol v2)

BRNR no longer has its own protocol implementation. The scope is now two parts, which can be
one engagement under NDA (BRNR's repository is private; the library is open source):

1. **`brnr-e2ee` 1.1.0** ([AshwinSathian/brnr-e2ee](https://github.com/AshwinSathian/brnr-e2ee)): its SPEC.md, THREATMODEL.md and
   source: X3DH, the Double Ratchet, Sesame-style session routing and recovery, signed bundles
   and device lists, safety numbers, the device-link ceremony, report disclosure, the release
   workflow (`.github/workflows/release.yml`, npm trusted publishing) and the test vectors.
2. **BRNR's use of it**, against the library's consumer responsibilities (SPEC §19):
   - shared caller flows: `brnr-contracts/src/e2ee/` (receive and conflict flow, send,
     recovery/refresh and control message, delete path, TOFU pin transitions, prekey lifecycle);
   - KeyStores: `brnr-web/src/crypto/e2ee/store.ts` (IndexedDB, one transaction,
     `navigator.locks`) and `brnr-mobile/src/crypto/e2ee/store.ts` (two-slot encrypted files,
     tombstones, replay sets, SecureStore, backup exclusion module);
   - adapters: `brnr-web/src/crypto/e2ee/index.ts`, `brnr-mobile/src/crypto/e2ee/index.ts`,
     mobile RNG and WebCrypto polyfill (`prng.ts`, `polyfill.ts`, `index.js`);
   - server trust boundary: `brnr-api/src/chat/e2ee.ts` and `chat.gateway.ts` (v2-only hello,
     bundle verification on upload, OTP pool, canonical-body and AD checks);
   - supply chain: the exact `brnr-e2ee` pin, the lockfile and `npm audit signatures` on every install path;
   - device revocation (`brnr-api/src/devices/`) and its interaction with the hello check.

## Out of scope

- Group chats / multi-party E2EE (BRNR is 1:1 by design).
- General application security (auth, rate limiting, infra) — covered separately by
  `/code-review security-review`-style internal review, not this engagement.
- Non-cryptographic UX review.

## Deliverables expected from the vendor

1. Written findings report, categorized by severity, cross-referenced to the specific file/function.
2. Confirmation (or refutation) that the 2026-07-12 audit's 19 findings stay closed after the
   move to `brnr-e2ee`, and that BRNR meets every SPEC §19 consumer responsibility.
3. Any new findings from independent review, with proposed remediations.
4. A statement on whether `brnr-e2ee`'s design and implementation are fit for production.

## Reference material for the vendor

- This repository at the merge of `sec/e2ee-v2-cutover`, and `brnr-e2ee` at tag `v1.1.0`.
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

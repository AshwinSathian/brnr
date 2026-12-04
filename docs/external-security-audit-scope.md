# External Cryptographic Audit — Scope Document (OQ6, L-4)

> Status: DRAFT — scope prepared, vendor not yet engaged
> Owner: project owner (business/procurement decision — outside engineering scope)
> Updated 2026-12-04 for E2EE protocol 3 (`brnr-e2ee` 2.0.0)

## Purpose

Commission an independent, external cryptographic review of BRNR's end-to-end encryption: the
`brnr-e2ee` 2.0 protocol and library, and BRNR's use of it. Neither has had an independent audit,
and neither has `@noble/post-quantum`. This document is what vendors quote against; it is not an
engagement.

## In scope

Two parts, which can be one engagement under NDA (BRNR's repository is private; the library is
open source, MIT).

1. **`brnr-e2ee` 2.0.0** ([AshwinSathian/brnr-e2ee](https://github.com/AshwinSathian/brnr-e2ee),
   tag `v2.0.0`): SPEC.md, THREATMODEL.md and the source. Suite
   `x25519-mlkem1024-chacha20poly1305-sha256-v3`:
   - the hybrid handshake: three X25519 exchanges, ML-KEM-1024 and the invite's `psk`, and the
     `pskTag` check before any ML-KEM work (SPEC §6);
   - invites: the commitment to the bundle and `psk`, `createInvite` and `verifyBundle` (SPEC §5);
   - the Double Ratchet with ChaCha20-Poly1305 and a random 12-byte nonce, padding and skipped
     keys (SPEC §7);
   - one session per conversation, founded only by the initiator; `withSession` and the
     `KeyStore` contract (SPEC §8–§10);
   - safety numbers v2 and the QR payload (SPEC §11), and report disclosure v3 (SPEC §12);
   - the use of `@noble/post-quantum` 0.7.1, the release workflow
     (`.github/workflows/release.yml`, npm trusted publishing) and the test vectors (SPEC §19).
2. **BRNR's use of it**, against the library's consumer responsibilities (SPEC §16):
   - shared caller flows: `brnr-contracts/src/e2ee/` (`sendText` founding from the invite,
     `receiveMessage` accepting it, the connect control, `sessionSafetyNumber`,
     `openConversation`);
   - the web KeyStore: `brnr-web/src/crypto/e2ee/store.ts` (IndexedDB, one transaction for the
     session and its prekey deletion, `navigator.locks`);
   - the web adapter: `brnr-web/src/crypto/e2ee/index.ts` (per-chat identity, the creator's
     prekey and invite, the joiner's stored invite, the launch sweep of old databases, safety
     numbers and their QR);
   - the invite link: `brnr-web/src/lib/chatCode.ts` (`/c#<code>.<ttl>.<commitment>.<psk>`
     parsing) and `brnr-web/src/pages/JoinPage.tsx` (bundle check before the seat claim; the
     fragment's life in the URL and history);
   - the chat session: `brnr-web/src/chat/session.ts` and `state.ts` (founding, resent connect
     controls, the 60 s couldn't-connect notice, the local-only session-lost exit, what is sent
     after a decrypt; see below);
   - the server trust boundary: `brnr-api/src/chat/e2ee.ts`, `chat.gateway.ts`, `lua.ts`
     (`CLAIM_SEAT`), `prekey-bundle.repo.ts`, `chats.service.ts` (the availability answer that
     carries the bundle) and `reports.service.ts`: the protocol-3-only hello, seat binding by
     seat secret and `boxPk`, the creator-only first-publish-wins bundle, the 16,384-byte body
     cap, the canonical-body and AD checks;
   - supply chain: the exact `brnr-e2ee` pin, the lockfile and `npm audit signatures` on every
     install path;
   - device revocation (`brnr-api/src/devices/`) and its interaction with the hello check.

### Events a client sends after a decrypt

The server sees these, so they can reveal decrypt outcomes (SECURITY.md, "Accepted limits").
In `brnr-web/src/chat/session.ts` (checked at commit 217b1fb), these are the only events that
depend on what happened to a received message:

| Event | When | What it reveals |
| --- | --- | --- |
| `SendMessage` with the creator's `connect` control (`onAccepted`) | At once, after a decrypt that accepted the founding handshake | The founding message was accepted |
| `SendMessage` for messages the creator queued before the joiner arrived (`flushQueue` in `onAccepted`) | Right after that connect | The same |
| `MessageSeen` (`sendReadReceipt`, from `MessageList`) | A received row is half on screen, receipts are on and the socket is up. Readable and unreadable rows both count; a message that decrypted to a hidden control or reaction has no row | For hidden messages: decrypt success (no receipt) or failure (receipt); for every row, when it was seen |
| `MessageBurn` (`sendBurn`) | 2 s after the person taps reveal on a view-once message, or on page hide; reveal needs decrypted text | The view-once message decrypted |
| `POST /v1/chats/reports` | Only when the person reports; only messages this tab decrypted | Those messages decrypted |
| Socket disconnect (`stop({ kind: "session_lost" })`) | A received message finds the stored session unreadable (checked before the decrypt) | This device lost its session |

Error codes are never sent (SPEC §16 item 8).

### Accepted limits to review

From SECURITY.md: the web host can read the invite in the fragment; a visited link stays in the
browser's global history; a damaged `psk` still takes seat 2; seats bind `boxPk` without proof of
possession; the events above; brnr-mobile is still on 1.1.0 and can't talk to web.

## Out of scope

- brnr-mobile, until it moves to protocol 3. It still runs `brnr-e2ee` 1.1.0.
- Group chats and multi-party E2EE (BRNR is 1:1 by design).
- General application security (auth, rate limiting, infra), covered by internal review.
- Non-cryptographic UX review.

## Deliverables expected from the vendor

1. A written findings report, by severity, cross-referenced to file and function.
2. Confirmation (or refutation) that BRNR meets every SPEC §16 consumer responsibility.
3. Any new findings, with proposed fixes.
4. A statement on whether `brnr-e2ee` 2.0's design and implementation are fit for production.

## Reference material for the vendor

- This repository at the merge of the e2ee 2.0 migration branch, and `brnr-e2ee` at tag `v2.0.0`.
- `SECURITY.md`: current posture, trust model, accepted limits and the decision log.
- `docs/plans/e2ee-2-migration/PLAN.md`: the migration's decisions and their reasons.

## Next steps (owner action required)

- [ ] Shortlist 2–3 vendors with published Signal-protocol-adjacent and post-quantum audit
      experience.
- [ ] Request quotes against this scope.
- [ ] Execute an engagement letter / SOW.
- [ ] Track remediation of any findings as a follow-up cycle.

This task (L-4/OQ6) is complete when an engagement is signed, not when this document is written.
Update the status line above once a vendor is engaged.

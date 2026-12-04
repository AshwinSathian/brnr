# RFC (proposal): a short safety phrase for BRNR chats

> Status: PROPOSED, for the brnr-e2ee track. Nothing here is built. Raised by audit finding
> UX-16 (docs/reviews/audit-web-2026-11-06/ux.md) during Phase 4 of PLAN-web-audit-2026-11.md.
> Written against brnr-e2ee 1.x. In 2.0 the chat identity key is the X25519 `boxPk`, bundles
> are not signed and there are no pins, so the open questions below need restating.

## Problem

Verification today means comparing 60 digits in 12 groups. Read aloud that takes about 45 s,
and people rarely do it unprompted. Phase 4 made it easier (digits first, Copy, a QR the other
phone can scan), but the in-person QR scan only works where the browser has BarcodeDetector,
and comparing over a call still means 60 digits.

A 4–5 word phrase would be read in a few seconds. A phrase that short can't simply be a
truncated fingerprint: a man in the middle who controls the server can grind key pairs until
the short value collides with the one the victim expects (loupe #17).

## Proposal

A commitment-based short authentication string, as in ZRTP:

1. Each device commits to its chat identity key before it learns the other's: it sends
   `H(boxPk ‖ nonce)` first.
2. Only after both commitments are exchanged does each device reveal `boxPk ‖ nonce`.
3. Both derive the phrase from `H(commit_a ‖ commit_b ‖ reveal_a ‖ reveal_b)`, mapped to 4–5
   words from a fixed list (about 44–55 bits).

A grinding attacker has one guess per session instead of offline search, so a short phrase is
safe.

## Open questions for the e2ee owner

- Where the commitment lives: in the prekey bundle (one extra field, signed), or a separate
  first message. Seats are claimed before the joiner sees the creator's bundle, which helps.
- Whether the existing pin and `verifiedAt` (web, Phase 4) carry over unchanged.
- Word list and language (an existing PGP or EFF list keeps it reviewable).
- The external audit (owner step) should cover this before it ships.

## Not in scope here

Any change to brnr-e2ee or the wire format. This file only records the proposal so the e2ee
session can pick it up.

# BRNR Relaunch — Master Plan
## Founder's Office — Execution Roadmap Across Five Agency Workstreams

**Status:** v1 — RATIFIED, synthesizing five independent agency engagements
**Mandate:** commissioned after a failed angel-investment pitch. Full critique on file; the summary that matters is that BRNR built genuinely strong E2EE/privacy infrastructure and pointed it at the one feature — anonymous stranger matchmaking — that turned that infrastructure into a legal and platform liability, while structurally lacking any growth mechanic and shipping under a name that collides with an established competitor.
**The only sacred constraint:** *ephemeral, secure, encrypted chats.* Every other property of the product — participant limits, session model, identity model, name, palette, feature set — was explicitly authorized to be added, removed, amended, expanded, or contracted without prejudice, in service of one goal: a holistic upward swing that makes BRNR a product an investor would back.
**Explicitly out of scope everywhere in this folder:** monetization/pricing/revenue-model work (goal is volume, traffic, usage, stickiness — a WhatsApp-shaped trajectory toward eventual acquisition, not near-term revenue); current personal-machine hosting and domain (intentional for this phase, not a gap to close); app-store submission timing (blocked on developer-account enrollment — plan gets the product to a submit-whenever-ready state, submission itself isn't an action item here).

---

## 1. The five workstreams

| # | Document | Agency | Owns |
|---|---|---|---|
| 01 | [`01-product-strategy.md`](01-product-strategy.md) | Product Strategy | What BRNR is now, the Random Chat decommission, the new participant model (1:1 + Ephemeral Rooms), personas, competitive positioning |
| 02 | [`02-trust-safety-compliance.md`](02-trust-safety-compliance.md) | Trust & Safety / Compliance | E2EE-compatible report/block design, age posture, regulatory strategy, store-policy compliance |
| 03 | [`03-engineering-architecture.md`](03-engineering-architecture.md) | Engineering / Architecture | How to actually build what 01 and 02 specify: group protocol design, report/block implementation, codebase remediation, audit plan |
| 04 | [`04-brand-identity.md`](04-brand-identity.md) | Brand Identity | The rename (BRNR → **Brass**, settled after five rounds), a worked-metal visual identity, voice/messaging, full-stack rebrand inventory |
| 05 | [`05-growth-distribution.md`](05-growth-distribution.md) | Growth & Distribution | The Ephemeral Rooms growth loop, launch sequencing, niche wedge, retention levers — all pre-revenue, adoption-only |

Each was commissioned independently but briefed against the prior documents in sequence (02 read 01; 03 read 01+02; 04 read 01; 05 read 01+02), and each was instructed to validate or refine what came before rather than re-litigate it. They agree with each other everywhere it matters and each surfaces its own open risks honestly rather than papering over them — read each document's own §"Open Questions / Risks" before executing its phases, not just this summary.

---

## 2. The five decisions this plan rests on

1. **Random Chat / anonymous matchmaking is deleted, not softened, not flagged off.** This was the single highest-liability surface in the product (the exact fact pattern that ended Omegle) and it is gone. No discovery, no stranger-pairing, no "explore," ever, in any future phase.
2. **The participant model becomes 1:1 (core) + Ephemeral Rooms (≤8, invite-only, parallel session type)**, built on pairwise Double Ratchet fan-out — zero new cryptographic primitives, reusing the already-hardened `@brnr/crypto` stack, gated on that stack's external audit completing first.
3. **Report and block become real, and are E2EE-compatible by construction**: a voluntary client-side "report bundle" (Signal's model, not Facebook's message-franking, not server-side scanning) and a code/session-scoped block (local hash-list + server-side rendezvous freeze) — because there is no persistent identity to block a *person*, only a chat artifact to freeze.
4. **The app ships at a 17+/Mature rating with explicit disclosures**, not 4+ — paired with Apple's Declared Age Range API as an advisory signal. This is honestly incomplete (UK OSA exposure isn't fully closed by rating alone) rather than falsely resolved.
5. **BRNR is renamed to Brass**, settled only after five rounds. "Cinder" (round 1) was a near-homophone collision with Tinder. "Fade" (round 2) collided with a live, same-pitch ephemeral-social app on Google Play; its runner-up "Dusk" collided with three chat/dating apps. "Cairn" (round 3) passed every collision check but was rejected by the founder directly as uncommon, ambiguous, and surname-like. "Ebb" (round 4) collided with a real Headspace AI feature, and — the more important lesson — its soft, breathy sound independently read as a wellness/meditation app regardless of that collision. Round 5 applied real naming methodology (Lexicon Branding's phonosemantics, the Abercrombie trademark-distinctiveness spectrum) and surfaced a structural finding: words that clearly *mean* "messaging" (Relay, Cue, Knock, Patch, Hail — all tested) are almost always already taken by a messaging product, because that's where every other founder's brainstorm also lands — the descriptive/suggestive end of the spectrum is the most collision-prone by construction. **Brass** — a real, simple, common word with zero collision found in messaging/chat/social/dating across live search, hard-consonant phonosemantics (precise/direct, not soft/wellness-coded), and no literal connection to "ephemeral" at all — is an *arbitrary* mark in Abercrombie terms, the same relationship Wire, Slack, and Uber have to what they actually do: the word doesn't describe the product, the product experience fills the word with meaning. The visual identity moves to a worked-metal register (satin brass with a controlled sheen for active use, one cool oxide-patina tone reserved for session-end states) — deliberately distinguished from v1's raw-fire ember palette, not a repaint of it — while the underlying structural design-system investment (spacing, motion-physics, component APIs) carries forward unchanged.

---

## 3. Master execution sequence

This is the "recommended order" — a dependency graph, not a calendar. Parallel lanes are marked; everything else is a hard gate. Doc-phase codes: **P**=Product(01), **T**=Trust&Safety(02), **E**=Engineering(03), **B**=Brand(04, phases A–E), **G**=Growth(05).

### Stage 1 — Cut and ratify (no dependencies beyond this document)
- **P0 / E0 — ✅ DONE (2026-07-14, commit `59a0a13`, tag `archive/random-chat-v1` at `ec03109`).** Random Chat deleted entirely (51 files touched, 3,261 deletions); dual-navigation-stack debt resolved in the same pass. Zero remaining `matchmaking`/`randchat` references confirmed by independent re-sweep. `verify` green except two pre-existing failures (missing `@brnr/contracts` media exports, pre-existing lint debt) independently confirmed to predate this change via the archive tag — not caused by this work, left untouched as out of scope. CHANGELOG entry added. Both source documents (`01-product-strategy.md` §3, `03-engineering-architecture.md` §5.1) now marked done in place rather than collapsed to a stub, so the full historical record stays visible until every phase in each document closes.
- **B-A — ON HOLD.** The rename is paused indefinitely at the founder's direction (five naming rounds — Cinder, Fade, Cairn, Ebb, Brass — each rejected for a different reason; see `04-brand-identity.md`'s version history). BRNR keeps its current name for now, Burner-collision risk accepted as a known, deliberate tradeoff rather than an oversight. **Nothing in Stage 3 (B-B through B-E) starts until this is explicitly resumed.** This does not block Stage 2 or Stage 4 — the engineering, trust & safety, and Rooms build tracks have no dependency on the name.
- **T-2** — Age-rating decision (17+/Mature) and disclosure copy drafted (not yet shipped — bundles into Stage 3's listing rewrite, so also effectively paused alongside B-A, though the decision itself doesn't require the rename and could be finalized independently if useful).
- **G0** *(implicit entry point)* — no growth action yet; G1 below is gated on P0, which is now satisfied.

**Current state:** the engineering cut is complete, and E1/T1 (report/block) — the only piece of Stage 2 that was pure engineering work — is now done too. What's left in Stage 2 (E2's audit engagement, B-B's identity assets) is gated on either a procurement action outside this plan's ability to self-execute, or on B-A resuming. The rename stays parked in Stage 1 until it's explicitly picked back up — Stage 3 simply doesn't start in the meantime, which is fine, since Stage 2/4/5 don't need it.

### Stage 2 — Harden (gated on Stage 1's engineering cut)
- **E1 / T1 — ✅ DONE (2026-07-14).** Real report/block flow shipped: `POST /chats/:chatId/reports` (Signal-model voluntary bundle, AES-256-GCM encrypted at rest, 30-day TTL, founder-review script) and `POST /chats/:chatId/block` (server-side rendezvous freeze via new `CHAT_FROZEN` WS error code + force-disconnect, derived from the chat's own remaining TTL) landed in `@brnr/contracts` + `brnr-api`; local, never-synced `sha256(chatId)` block-lists and preview-before-send report UI shipped on both `brnr-mobile` and `brnr-web`, including pre-join block-list checks so a re-shared code can't be rejoined from a device that blocked it. `ChatEvents.ReportConcern` left untouched per spec (still the lightweight secondary signal, not the reporting feature). Full unit coverage added server- and client-side (crypto round-trip/tamper tests, window/cap-trimming logic, gateway CHAT_FROZEN regression tests); `verify` green on all four packages (`brnr-contracts`, `brnr-api`, `brnr-mobile`, `brnr-web`) aside from the same pre-existing, independently-confirmed debt noted in Stage 1 (media-export typecheck gap, missing `brnr-web` eslint config, one unrelated pre-existing lint/typecheck item each in `brnr-api`/`brnr-mobile`).
- **E2 / P1** — Commission the external `@brnr/crypto` audit (Engagement 1: 1:1 protocol implementation review, SimpleX-2022-shaped, low-to-mid five figures — `03-engineering-architecture.md` §6). This closes **OQ6** from the E2EE hardening RFC. Not an engineering task this plan's execution can close by itself — requires actually retaining a firm.
- **B-B** — Core identity assets: wordmark, the satin-brass/oxide-patina palette tokens, app-icon concept (`04-brand-identity.md` §4). Gated only on B-A; runs in parallel with E1/E2, not blocked by them.

**Exit:** report/block live and tested — ✅; audit scheduled or complete with no open P0/P1 findings — ⏳ still open, outside engineering's ability to self-close; new design tokens finalized and re-validated against WCAG AA (`contrast.ts`) — ⏳ pending B-B.

### Stage 3 — Rebrand and store readiness (gated on Stage 1; coordinate with Stage 2's file changes)
- **B-C** — Codebase rename, one atomic scripted pass across all six touchpoint categories in `04-brand-identity.md` §6 (162 files / ~802 matching lines at time of writing). **Sequence this after Stage 2's report/block PR lands**, not before — both touch `SettingsDrawer.tsx` and `chat.gateway.ts`, and the brand doc explicitly flags this collision risk. **Also folded into this step, surfaced during the v3 brand pass and still unresolved as of v5:** `docs/design-system.md`, `brnr-mobile/README.md`, and `brnr-web/src/index.css` currently name the live, shipped visual system itself "Cinder" (warm ember on deep charcoal) — a separate, real, already-in-production usage of the same word rejected as the product's brand name in round 1. This needs renaming alongside the palette work in B-B/B-C, not left as a stray reference once the product is called Brass.
- **B-D / T-listing** — One combined rewrite of `docs/appstore-listing.md` and related docs, merging the naming pass with the T&S-required 17+/UGC-disclosure pass (`02-trust-safety-compliance.md` §5, `04-brand-identity.md` §"Phase D") — **one edit, not two.**
- **P2** — Store-readiness self-review against current App Store Guideline 1.2 / Play UGC policy, confirming no residual "meet someone" framing survives anywhere in copy or screenshots.
- **T3** — Integrate Apple's Declared Age Range API as an advisory signal (gated on the 17+ rating from Stage 1/T-2 actually shipping in this stage).

**Exit:** full rebrand live across mobile/web/docs; `docs/appstore-listing.md` compliance checklist (`02-trust-safety-compliance.md` §5) fully green; product left in a submit-whenever-ready state (actual submission stays outside this plan's scope, pending developer-account enrollment).

### Stage 4 — Build Ephemeral Rooms (gated on Stage 2's audit closing clean)
- **E3 / P3** — Build Rooms behind a flag: `RoomGateway`, invite-link generation/redemption, ≤8 cap, duration-based self-destruct (`03-engineering-architecture.md` §3). **Hard entry gate, stated in the engineering doc itself: this does not start "in earnest" until (a) Engagement 1's audit is clean or has no open P0/P1s, and (b) a cryptographer/security-reviewer has separately signed off on the pairwise-fan-out spec — this document's own proposal is not that sign-off.**
- **Integration note for whoever executes this stage:** `05-growth-distribution.md` §3 specifies invite links should default to **multi-use, capped at the room's participant limit** (one link pasted into a group chat, not N single-use codes) — this is a growth requirement layered onto, not contradicting, the engineering doc's token-hashing security design (`03-engineering-architecture.md` §3.1). Confirm the invite-token implementation supports bounded multi-redemption before calling this stage done.
- **G2** — Once a demoable build exists: hand-seed the first 20–30 rooms via hackathons/dev-meetups (`05-growth-distribution.md` §5 step 1) to produce case-study material for Stage 6.

**Exit:** Rooms functional behind a flag; first real (if small) usage cohort exists.

### Stage 5 — Prove the group protocol (gated on Stage 4 shipping with real usage)
- **E4** — Commission Engagement 2 (group-protocol design review, SimpleX-2024-shaped, narrower/cheaper than Engagement 1) against the shipped, exercised implementation, not a paper design.
- **G2 (cont.)** — Continue wedge seeding toward mutual-aid/tenant-organizing networks (`05-growth-distribution.md` §5 step 2), sourced from directories like Mutual Aid Hub, once the build is stable enough to demo honestly.

**Exit:** audit clean, no open P0/P1s; Rooms flag removed; a handful of real case studies in hand.

### Stage 6 — Public launch (gated on Stage 3 + Stage 5)
- **G3** — Sequenced within one tight window: Hacker News Show HN → r/privacy / r/PrivacyGuides / r/selfhosted / r/degoogle → Product Hunt (Privacy topic) → targeted security-press pitch, in that order, each with community-specific framing (`05-growth-distribution.md` §4).
- **B-E** — Public-facing cutover of domain/store listings to the new name — gated on infra/domain decisions this plan deliberately leaves out of scope; do not let this block the rest of Stage 6.
- **T4** — Store resubmission preparation under the updated rating/category (execution itself waits on developer-account enrollment, outside this plan).

**Exit:** community launch executed; product publicly demoable under its new name and safety posture.

### Stage 7 — Measure and iterate (ongoing, no exit)
- **P4 / G4** — Run the Sean Ellis / Superhuman-style PMF survey (`01-product-strategy.md` §2.3) and instrument the Rooms funnel end-to-end (invite sends → clicks → joins → participant-to-creator conversion, `05-growth-distribution.md` §7) as **one combined measurement effort**, not two separate surveys.
- **P5 / E5 / G5** — Standing iteration: prioritize the 6–12 month feature list against real PMF data; re-run the Sender-Keys/MLS tradeoff analysis (`03-engineering-architecture.md` §2.1) if usage justifies moving beyond O(n²) fan-out; keep launch/community activity running as a standing process rather than a one-time push.

---

## 4. How to use this folder

This folder is a **live execution board, not an archive.** As each stage above exits:

1. Mark the corresponding phase(s) done in the constituent document(s) (strike through or annotate the phase heading with a completion date and the commit/PR that closed it).
2. Once **every** phase in a given document (01–05) is marked done, **delete that document from this folder** in the same commit that completes its final phase — its content is now expressed in the codebase, the shipped product, and CHANGELOG.md, not in a planning doc that would otherwise drift out of sync with reality.
3. This document (00) is the last to go — once Stage 7 is running as a standing process and 01–05 have all been cleared, collapse this file to a short pointer in `CHANGELOG.md` ("relaunch plan executed — see git history") rather than leaving a stale roadmap in the repo.
4. If execution reveals a stage's plan was wrong in a way that matters, edit the relevant document in place and note why — don't silently drift from what's written, and don't let a stale doc block progress either. Each agency document's own "Open Questions / Risks" section is the place new findings belong.

---

## 5. What this plan does and does not claim

**Does:** close the specific fact pattern that failed the investment pitch (stranger-pairing liability, zero moderation, brand collision, no structural growth mechanic); replace it with a narrower, legally coherent product that has exactly one deliberate, bounded, evidence-grounded bet on network effects (Ephemeral Rooms); keep every addition compatible with the one constraint that was never on the table.

**Does not:** guarantee the Rooms K-factor bet pays off (`05-growth-distribution.md` §8 is explicit this is unresolved until real usage data exists, with a named fallback if it doesn't); fully close UK Online Safety Act exposure (`02-trust-safety-compliance.md` §7 — rating alone isn't a safe harbor); resolve domain/hosting/store-enrollment questions (explicitly out of scope throughout); or promise a specific timeline (every phase above is gated by dependency, not by date, because this is a solo/small-team execution reality, not a funded team's calendar).

That is the honest shape of a relaunch plan built to survive the next round of investor scrutiny rather than merely to answer the last one.

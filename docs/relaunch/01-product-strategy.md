# BRNR Product Strategy — Post-Pitch Relaunch Plan
## RATIFIED — Founder Mandate Accepted

**Status:** v1 — commissioned after failed angel pitch, grounded in external research
**Mandate source:** Founder's office, verbal + written brief, July 2026
**Non-negotiables:** Random Chat is decommissioned. "Ephemeral, secure, encrypted chats" is the only sacred idea. No monetization plan. No infra constraints.

---

## 1. Executive Summary

**Verdict:** The investor was right, and the fix is a subtraction, not an invention. BRNR built genuinely hard, genuinely good infrastructure (E2EE via X3DH + Double Ratchet, Redis TTL-only storage, zero PII, redacted logging — see [`docs/design-v2-plan.md`](/Users/ashwinsathian/Documents/Personal/brnr/docs/design-v2-plan.md) and the E2EE hardening RFC in project memory) and pointed it at the one feature — anonymous stranger pairing — that turns good infrastructure into a legal and platform liability. Random Chat is the exact fact pattern that ended Omegle: random pairing + no moderation + E2EE opacity + a low age rating. It is being removed entirely, not softened.

What remains after the cut — the 12-character-code, two-party, E2EE, memory-only burner chat — is not a lesser product. It is a *correctly scoped* one: the only feature in the app that is legally clean, architecturally proven, and directly on-thesis for "ephemeral, secure, encrypted." The strategic error was never the burner chat; it was bolting a Chatroulette clone onto it and calling the pair a product.

**New one-sentence product thesis:** BRNR is the only messaging product that is zero-identity **and** ephemeral-by-default at the same time — every competitor picks one property or the other, never both — and it will win by being the fastest, most trustworthy way to have a conversation (or a small, invite-only group conversation) that is designed from the ground up to leave no trace and require no account.

The path to volume is not virality through randomness; it's utility-first distribution (Dropbox's "come for the tool, stay for the network" pattern) combined with one deliberate, tightly-scoped addition to the participant model — small ephemeral groups — which is the single growth mechanic the investor correctly identified as missing and which does *not* require reintroducing anonymous-stranger risk.

---

## 2. Research Findings

### 2.1 Why anonymous-pairing products die (and why "add moderation" doesn't save them)

- **Omegle** shut down in November 2023 as a settlement condition in *A.M. v. Omegle*, where an Oregon federal court let product-design liability claims proceed *independent of Section 230* — the theory being that the random-pairing algorithm itself, which matched an 11-year-old with an adult predator, was a defective product design, not merely third-party content Omegle merely hosted. Omegle was separately flagging over 600,000 CSAM incidents/year to NCMEC before it shut down. [NPR](https://www.npr.org/2023/11/09/1211807851/omegle-shut-down-leif-k-brooks) · [C.A. Goldberg Law](https://www.cagoldberglaw.com/ca-goldberg-pllc-requires-omegle-com-to-shut-down-forever-as-settlement-term-in-product-liability-lawsuit-for-sex-trafficking-our-client/) · [Lawfare on Section 230 implications](https://www.lawfaremedia.org/article/what-the-omegle-shutdown-means-for-section-230)
- **NGL / Yolo** — the FTC and LA District Attorney took action against NGL in July 2024: $5M settlement, permanent ban from serving under-18 users, findings that its "AI moderation" was largely fictional, and a complaint that explicitly notes NGL's founders copied Yolo's design *after* reading about the harm Yolo had already caused — evidence this is a repeating pattern, not a one-off. [FTC](https://www.ftc.gov/news-events/news/press-releases/2024/07/ftc-order-will-ban-ngl-labs-its-founders-offering-anonymous-messaging-apps-kids-under-18-halt) · [CNN](https://www.cnn.com/2024/07/09/tech/ftc-ngl-anonymous-messaging-app-teens)
- **Yik Yak / Whisper** — Yik Yak's collapse (2017) was driven by cyberbullying/harassment fallout, campus bans, and a 76% download decline in one year; when Yik Yak was revived, UNC's university system banned it again alongside Whisper, Fizz, and Sidechat in 2024, citing "reckless disregard for the wellbeing of young people." Whisper survived longer only by staying in permanent crisis-response mode. The pattern holds across the category: **standalone anonymous social apps rarely become sustainable businesses; the cost of toxic content eventually exceeds any growth they generate.** [TechCrunch](https://techcrunch.com/2024/03/07/anonymous-social-apps-face-another-reckoning-as-unc-system-to-ban-yik-yik-fizz-sidechat-whisper/) · [Failory](https://www.failory.com/cemetery/yik-yak)
- **Apple's own rules just tightened, actively, this year.** In February 2026 Apple updated App Review Guideline 1.2 to *explicitly name* "random or anonymous chat" alongside Chatroulette-style experiences as content that "does not belong on the App Store and may be removed without notice" — a change from the prior, vaguer language, and notably it now applies regardless of what moderation tooling an app claims to have. This is not a hypothetical risk BRNR would be building toward; it is current policy. [9to5Mac](https://9to5mac.com/2026/02/06/apple-says-random-or-anonymous-chat-apps-no-longer-welcome-on-the-app-store/) · [MacTech](https://www.mactech.com/2026/02/06/apple-updates-its-app-review-guidelines-with-expanded-list-of-apps-with-objectionable-content/)
- **Wickr Me** (Amazon) stopped accepting new users in Dec 2022 and was fully discontinued Dec 2023. Amazon's official framing was "strategic focus on enterprise" (AWS Wickr / Wickr Enterprise continue unaffected), but NBC News reporting tied the *consumer* app's death to it becoming a preferred venue for CSAM trading — precisely because it let people sign up with zero identifying information and no accountability structure. The lesson for BRNR: **identity-free is fine; identity-free *combined with* stranger-discovery is the dangerous combination.** BRNR's burner chat requires an out-of-band code exchange between two people who already have a relationship — there is no discovery surface at all. [TechCrunch](https://techcrunch.com/2022/11/21/amazon-wickr-app-shutting-down/) · [Wikipedia](https://en.wikipedia.org/wiki/Wickr)
- **Correction to the brief's premise on Dust (Cyber Dust):** research shows Dust is *not* defunct — it's still live on both app stores, reportedly still generating meaningful revenue, with updates as recent as August 2025. This is actually a useful data point *for* the strategy, not against it: Dust proves a disappearing-message utility with **no stranger-pairing, no groups, no virality engine** can survive quietly for over a decade as a niche tool. It never became a giant, but it also never became a legal case study. That is the acceptable downside case for BRNR if the groups bet in Section 4 doesn't pan out. [App Store listing](https://apps.apple.com/us/app/dust-a-safer-place-to-text/id690158616)

### 2.2 The competitive gap nobody currently owns

Every mainstream secure-messaging product picks *one* of "no identity" or "ephemeral by default" — never both:

- **Signal** made disappearing messages the *default for new chats* in 2024, a meaningful move toward BRNR's territory — but it still requires a phone number and is built around persistent identity and message history as the norm. [Comparison source](https://factually.co/product-reviews/electronics-tech/signal-vs-whatsapp-privacy-comparison-2026-fc0add)
- **Telegram's Secret Chats** are the closest historical analogue to what BRNR does by default, and they prove the "bury it as an opt-in" strategy fails: only an estimated **8% of Telegram conversations** use Secret Chats, the feature requires four taps and both parties online simultaneously, and it doesn't exist at all for groups, which are 65% of Telegram's usage and never E2EE. [CyberInsider](https://cyberinsider.com/secure-encrypted-messaging-apps/telegram/) · [invitemember.com](https://blog.invitemember.com/how-do-telegram-secret-chats-work/)
- **WhatsApp** has disappearing messages but opt-in, not default, and still requires a phone number tied to Meta's identity graph.
- **Threema, Session, SimpleX Chat** all achieve no-phone-number identity (Threema: random ID; Session: Session ID over onion routing; SimpleX: no identifiers of any kind, audited by Trail of Bits in 2022 and 2024 with a further review scheduled for June 2026) — but none of them are ephemeral *by default*; all retain history unless the user manually configures otherwise. [Threema comparison](https://threema.com/en/products/private/messenger-comparison) · [SimpleX security](https://simplex.chat/security/)

**The gap:** nobody ships a product where the *default*, zero-configuration state is "no account, no phone number, and the conversation disappears" at the same time. BRNR already builds this for its 1:1 mode. That is the entire differentiated asset worth keeping and the entire market gap worth owning — it doesn't need Random Chat to be interesting.

### 2.3 Frameworks for utility-without-network-effects, and why groups still matter

- **Andrew Chen's "come for the tool, stay for the network"** (Dropbox: file sync as the single-player tool, shared folders as the network layer) is the applicable growth pattern for a non-network utility — but Chen is explicit that the tool-to-network transition converts only a minority of users and has to be deliberately engineered, not assumed. [Sachin Rekhi summary](https://www.sachinrekhi.com/p/andrew-chen-the-cold-start-problem)
- **Casey Winters:** a flattening retention curve on the core action is the real signal of product-market fit, and — critically — "it's very hard for single-product solutions to maintain long-term retention without network effects." This directly supports the investor's critique: a pure 1:1 utility with no network layer at all is retention-capped no matter how well it's built. [Casey Accidental](https://caseyaccidental.com/what-is-good-retention)
- **Superhuman's Sean Ellis PMF survey** ("How would you feel if you could no longer use this product?", 40% "very disappointed" threshold) is the right instrument to run against BRNR's *actual* early users once relaunched, rather than guessing at fit — Superhuman itself started at 22% and narrowed its target segment to climb past 40%. This is the mechanism recommended in Phase 4 below to validate persona-fit before further roadmap investment. [First Round Review](https://review.firstround.com/how-superhuman-built-an-engine-to-find-product-market-fit/)
- **Unmet demand for purpose-built ephemeral groups already exists and is currently jury-rigged.** Discord users explicitly request scheduled, time-limited temporary channels/servers that don't currently exist as a first-class, non-manual feature; today "temporary" Discord servers only self-destruct when the creator's session ends, not on a schedule. The workaround pattern — spin up a group in a general-purpose tool, use it for an event, then manually delete it — is the exact behavior a purpose-built "ephemeral room" product could absorb outright. [Discord community thread](https://support.discord.com/hc/en-us/community/posts/7911834919959-Temporary-Discord-Servers)

---

## 3. Decommissioning Plan — Random Chat / Matchmaking

**✅ DONE — 2026-07-14, commit `59a0a13` (`archive/random-chat-v1` tag at `ec03109`).** All files below removed/edited as specified (plus a few not caught by the original grep — `brnr-mobile/src/locales/en.json`, `app/start.tsx`, and a "stranger" phrasing hit in `02-start-page.spec.ts` — found and closed during execution), the orphaned `PATCH /devices/availability` endpoint deleted as a consequence, dual-nav-stack cleanup (§5.1 of the engineering doc) done in the same commit, zero remaining references confirmed by independent re-sweep, `verify` green except two pre-existing failures confirmed unrelated (predate this change, tied to an in-progress media feature). Retained below for historical reference only.

**Principle:** BRNR is pre-launch and not on any app store, so there is no live user base to migrate and no persistent chat history to preserve (the product is ephemeral by design — there is nothing to lose by deleting the feature). This makes decommissioning a pure engineering task with no user-facing sunset campaign required. If any TestFlight/internal beta tester has discovered the feature, a single changelog line is sufficient: *"Random Chat has been removed. BRNR is now focused exclusively on ephemeral, secure two-party (and soon small-group) chat."*

**Disposition:** delete from `main`, not feature-flag-off. A feature flag preserves the liability surface (the code path still exists and could be re-enabled by mistake) for zero benefit given there are no live users to preserve continuity for. Before deletion, cut a `archive/random-chat-v1` git tag for historical reference — git history is preserved regardless under AGPLv3, so nothing is actually lost.

**Sequencing:** this is Phase 0, ahead of everything else in Section 7. It removes the single highest-liability code path immediately, and it also *simplifies* the codebase before any new group-chat work begins, so later phases aren't built alongside dead code.

### Files/modules affected (confirmed via repo grep)

**`brnr-api` (backend) — delete outright:**
- `brnr-api/src/matchmaking/` — entire module: `matchmaking.gateway.ts` (WS gateway, `/matchmaking` namespace, join/leave/availability handlers), `matchmaking.service.ts` (Redis Lua-script FIFO queue), `matchmaking.module.ts`, `dto.ts`, `matchmaking.service.spec.ts`
- `brnr-contracts/src/ws/matchmaking.events.ts`, `brnr-contracts/src/ws/matchmaking.types.ts` — delete; remove their `export *` lines from `brnr-contracts/src/index.ts`

**`brnr-api` — edit (remove matchmaking-specific code, keep the file):**
- `brnr-api/src/app.module.ts` — remove `MatchmakingModule` import and registration
- `brnr-api/src/common/constants/redis.constants.ts` — remove `MATCHMAKING_KEYS` and `MATCHMAKING_LIMITS`
- `brnr-api/src/devices/devices.service.ts` and `brnr-api/src/devices/repos/device.repo.ts` — remove `setRandomChatAvailable` / availability-flag logic tied to `MATCHMAKING_KEYS.AVAIL`
- `brnr-api/src/metrics/metrics.service.ts` — remove `matchmakingMatchesTotal` and `matchmakingQueueDepth` Prometheus metrics
- `brnr-api/src/push/push.service.spec.ts` — remove matchmaking-related test fixtures

**`brnr-mobile` — delete outright:**
- `brnr-mobile/src/screens/MatchmakingScreen.tsx`, `brnr-mobile/src/hooks/useMatchmaking.ts`, `brnr-mobile/src/ws/matchmaking.ts`, `brnr-mobile/app/matchmaking.tsx`

**`brnr-mobile` — edit:**
- `brnr-mobile/app/_layout.tsx` and `brnr-mobile/App.tsx` — remove `useMatchmaking` import/usage and the `'matchmaking'` screen case. **Note:** these two files appear to be parallel navigation entry points (a legacy `App.tsx` and an Expo Router `app/_layout.tsx`); this decommissioning is a good forcing function to also resolve or document which is canonical.
- `brnr-mobile/src/app/AppView.tsx`, `brnr-mobile/src/app/types.ts` — remove the matchmaking route/type
- `brnr-mobile/src/context/AppSessionContext.tsx` — remove matchmaking session state
- `brnr-mobile/src/screens/SettingsScreen.tsx` — remove the "Random Chat" toggle section
- `brnr-mobile/src/screens/StartChatScreen.tsx`, `brnr-mobile/src/screens/start/StartChatForm.tsx` — remove the Random Chat entry CTA
- `brnr-mobile/src/state/preferences.ts`, `brnr-mobile/src/state/session.ts` — remove persisted `randomChatAvailable` state
- `brnr-mobile/src/styles/microcopy.ts` — remove `Copy.randomChat.*` strings
- `brnr-mobile/src/styles/motion.ts` — remove matchmaking-only (sonar-ring) animation presets if isolated to that screen

**`brnr-web` — delete outright:**
- `brnr-web/src/pages/MatchmakingPage.tsx`, `brnr-web/src/hooks/useMatchmaking.ts`
- `brnr-web/tests/e2e/06-matchmaking.spec.ts`

**`brnr-web` — edit:**
- `brnr-web/src/App.tsx` — remove the `/match` route and its import
- `brnr-web/src/components/settings/SettingsDrawer.tsx` — remove the Random Chat toggle and the "Next stranger" button (`isRandomMatch` branch)
- `brnr-web/src/pages/ChatPage.tsx` — remove `isRandomMatch` / next-stranger branching
- `brnr-web/src/pages/StartPage.tsx` — remove the Random Chat entry CTA
- `brnr-web/src/state/preferences.ts`, `brnr-web/src/hooks/usePreferences.ts` — remove `randomChatAvailable`
- `brnr-web/tests/e2e/02-start-page.spec.ts`, `04-routing.spec.ts`, `05-chat-page.spec.ts`, `07-accessibility.spec.ts`, `08-e2e-flows.spec.ts`, `tests/e2e/helpers.ts` — remove matchmaking-related assertions/fixtures (partial edits, not deletions)

**Docs — no action required, verified clean:** `docs/appstore-listing.md`, `docs/privacy-policy.md`, `docs/appstore-submission-checklist.md`, and `docs/beta-readiness.md` were grepped and contain zero references to random/matchmaking/stranger content — nothing to retract publicly. `docs/design-v2-plan.md` references `MatchmakingScreen` as a historical, already-ratified design artifact; leave it as-is (it documents work that was done, not a live spec) rather than editing history.

**Exit criteria for Phase 0:** zero references to `matchmaking`/`randchat`/`Random Chat` remain outside git history; `yarn tsc --noEmit` clean in all three packages; e2e suite green; CHANGELOG entry added.

---

## 4. New Product Scope and Roadmap

### Participant-model decision: **stay 1:1 as the core, add small ephemeral groups as a parallel session type.** (Not "either/or" — "both, sequenced.")

This directly answers the investor's structural critique without reopening the anonymous-pairing risk, because groups here means **invite-only, out-of-band-shared links among people who already chose each other** — the same trust model as the existing 12-character code, just extended to more than two participants. There is no discovery, no queue, no stranger-matching anywhere in this model.

**Why not stay 1:1 forever:** Casey Winters' framework says a single-product utility with zero network layer is retention-capped regardless of execution quality. The investor's "no coherent answer to why would they come back tomorrow" critique is really this same point restated. A 1:1 burner chat is used once per relationship-need; a small ephemeral group (a trip, an event, a project) creates recurring, invite-driven usage with a real K-factor, because each group invite reaches N-1 new potential users instead of 1.

**Why not go straight to full group chat like Telegram/WhatsApp:** that reopens the exact audit-surface argument that justified the original 2-participant cap, and does so without a moderation story, which is the second half of what killed the anonymous-pairing apps (unmoderated many-to-many content, even among "invited" members, scales differently than 1:1). The fix is to cap group size intentionally (a working number to validate: **≤ 8 participants**, small enough that "everyone in the room already knows why they're there" holds as an assumption) and — critically — to avoid inventing new cryptography. The pragmatic, minimal-new-audit-surface implementation is **pairwise Double Ratchet fan-out**: each pair of participants in a room maintains its own already-audited pairwise session (the same primitive the 1:1 chat already uses via `@brnr/crypto`), and the client multicasts locally. This is less elegant than Signal's Sender Keys but requires zero new cryptographic primitives to reach an audit — it reuses exactly what's already been hardened per the E2EE hardening RFC. Sender Keys (Signal's actual group protocol) is a credible Phase 3+ upgrade once the fan-out MVP has proven the feature is wanted.

### Feature set

**Near-term (Phase 0–2, see Section 7):**
- Remove Random Chat entirely (Section 3)
- Harden and finish external audit of the existing 1:1 `@brnr/crypto` protocol (already substantially done per the E2EE hardening RFC — this is the completion, not a new build)
- Store-readiness pass: confirm app-store guideline 1.2 compliance now trivially holds (no UGC discovery surface at all post-decommission), refresh screenshots/listing copy to drop any residual "meet someone new" framing if present

**6–12 month horizon:**
- **Ephemeral Rooms** — small (≤8 participant), invite-link-driven, E2EE group sessions using pairwise fan-out; same TTL/panic-wipe model as 1:1 chat, extended to the group
- **Scheduled self-destruct for rooms** — a room can be created with a duration ("this event," "48 hours," "until everyone leaves") rather than only a fixed TTL — directly answers the "temporary Discord server" gap identified in research (2.3)
- **Ephemeral media drops** — a photo/voice note that's viewable once or for N seconds within a session, reusing the existing ephemerality mechanic rather than adding a new one (this is a UI/UX extension of "disappears," not a new trust model)
- **Invite-link hardening** — since links are now the growth surface (replacing viral randomness), the link-generation/redemption flow needs the same security rigor as chat codes today (rate-limiting, single-use options, no link content in server logs)

Each of these reinforces "ephemeral, secure, encrypted" rather than diluting it: no feature above requires a persistent account, a phone number, a contacts graph, or content retention. The one new trust boundary (going from 2 to N participants) is deliberately bounded and reuses existing, already-hardened cryptography rather than inventing a new one.

---

## 5. Target Userbase

Ranked by fit with the ephemeral+secure thesis and realistic reachability:

1. **The off-platform contact handoff (highest reachability, high frequency)** — someone on a marketplace app (Craigslist, Facebook Marketplace), a dating app, or a recruiting/interview flow who needs to coordinate logistics with a stranger *without* giving out a permanent phone number. Today this is jury-rigged by just handing over a real number, a Google Voice number, or staying inside the host platform's clunky native chat. BRNR's 1:1 burner code is a strictly better fit than any current default. High frequency of the underlying need (repeats every transaction) is what makes this the volume driver, even though it's the least "exciting" persona.
2. **The pre-event ephemeral coordination group (the growth mechanic)** — a bachelor/bachelorette weekend, a pop-up meetup, a short-term project group, people splitting a purchase — currently jury-rigged as a WhatsApp/Discord group that outlives its purpose and either gets manually deleted or left to rot. This is the persona the new Rooms feature (Section 4) is built for, and it is the one with real invite-driven K-factor > 1.
3. **The high-sensitivity one-time exchange (highest thesis-fit, lower reach)** — a journalist and a source, someone sharing a password/ID/medical detail once, a person coordinating a safety plan who needs zero device-forensic trace. This persona is best served today by BRNR's existing panic-wipe + memory-only model, better than Signal's opt-in disappearing-messages default, but it's a narrower audience and harder to reach through conventional channels (word of mouth in specific trust communities, not general marketing).
4. **The privacy-first daily-driver switcher (aspirational, lowest near-term reach)** — someone actively trying to leave WhatsApp/Telegram for reasons of principle. This persona has the most competition (Signal, Threema, Session, SimpleX Chat are all already fighting for them) and the weakest match to "ephemeral" specifically, since many of them want persistent history, just privately. Not a near-term acquisition target; worth revisiting if Rooms succeeds and BRNR needs a broader positioning.

---

## 6. Competitive Positioning

| | **BRNR (proposed)** | Signal | Telegram (Secret Chats) | WhatsApp | Threema | Session | SimpleX Chat |
|---|---|---|---|---|---|---|---|
| Identity required | **None — no account, no phone number** | Phone number | Phone number | Phone number | None (paid, random ID) | None (Session ID) | None (no identifiers at all) |
| Default ephemerality | **Yes — memory-only, TTL/session-expiry, panic wipe, zero config** | Opt-in (default for *new* chats since 2024) | Opt-in, buried (4 taps, both online) | Opt-in, not default | No (self-destruct is a manual add-on) | No | No (disappearing messages is a manual setting) |
| Group support | 1:1 today; ≤8-participant ephemeral rooms on roadmap (pairwise fan-out) | Yes, audited (Sender Keys) | Yes, but groups are **not E2EE at all** | Yes, E2EE | Yes | Yes | Yes |
| Audit status | Internal hardening complete (E2EE RFC, 19 findings closed); external audit pending | Multiple independent audits, long track record | Mixed / partial (MTProto, not fully E2EE by default) | Signal Protocol under the hood | Independently audited | Audit coverage less publicly visible | Trail of Bits, 2022 + 2024, next review scheduled June 2026 |
| Platform | Mobile (Expo/RN) + Web PWA | iOS/Android/Desktop/Linux | iOS/Android/Desktop/Web | iOS/Android/Desktop/Web | iOS/Android/Desktop | iOS/Android/Desktop | iOS/Android/Desktop |

The empty top-left quadrant — **no identity requirement AND ephemeral by default, simultaneously** — is the position nothing else in the table occupies. That is the entire competitive bet.

---

## 7. Phased Action Plan

Phases are ordered by dependency, not calendar time; each has explicit entry/exit criteria so it can be marked done and archived independently.

**Phase 0 — Decommission Random Chat — ✅ DONE (2026-07-14, `59a0a13`)**
*Entry:* mandate accepted (this document).
*Exit:* all files/modules in Section 3 removed or edited as specified; zero remaining references to matchmaking/randchat outside git history; full type-check and e2e suite green; CHANGELOG entry added; `archive/random-chat-v1` tag cut.

**Phase 1 — Complete 1:1 core hardening**
*Entry:* Phase 0 complete.
*Exit:* external/independent audit of `@brnr/crypto` scheduled or completed (closing OQ6 from the E2EE hardening RFC); no open P0/P1 findings against the 1:1 protocol.

**Phase 2 — Store-readiness pass on the 1:1 product**
*Entry:* Phase 1 audit clean.
*Exit:* internal self-review against current App Store Guideline 1.2 and Play policy confirms no UGC-discovery surface exists; listing copy/screenshots reviewed for any residual "meet someone" framing; app-store submission itself is *not* gated on developer-account enrollment per the founder's instructions, but the product is left in a submit-whenever-ready state.

**Phase 3 — Ship Ephemeral Rooms (small groups)**
*Entry:* Phase 1 complete (reusing already-audited pairwise crypto is the whole point — don't start this before the 1:1 primitive is trusted).
*Exit:* pairwise-fan-out group session type shipped behind a flag; invite-link flow security-reviewed with the same rigor as chat-code generation; group size cap and duration-based self-destruct implemented; flag removed once stable.

**Phase 4 — Measure product-market fit**
*Entry:* Rooms live for a real (even if small) user cohort.
*Exit:* Sean Ellis / Superhuman-style PMF survey run against actual users; segment-level "very disappointed" scores collected per persona in Section 5; decision made on whether to double down on Rooms, the 1:1 handoff use case, or both.

**Phase 5 — Roadmap iteration**
*Entry:* Phase 4 data in hand.
*Exit:* N/A — ongoing; this phase consumes the PMF data to prioritize the "6–12 month horizon" feature list in Section 4 (media drops, scheduled destruct refinements, Sender Keys upgrade if fan-out proves the demand) rather than building them speculatively.

---

## 8. Open Questions / Risks

- **Does pairwise fan-out for groups actually keep audit surface small enough, or does it just move complexity into client-side multicast logic that's equally risky?** This needs a cryptographer/security-reviewer sign-off before Phase 3 starts in earnest, not an assumption baked into this document.
- **Is "ephemeral + zero-identity" alone a strong enough hook without any network effect, even with Rooms added?** Casey Winters' framework says single-product utilities without network effects are retention-capped; Rooms is a bet that invite-driven small groups *are* a real (if modest) network effect, but this is unproven until Phase 4's PMF data exists.
- **Age-gating and store rating remain open even after Random Chat is gone.** Removing the stranger-pairing surface removes the *specific* Omegle/NGL fact pattern, but an E2EE app where the operator structurally cannot see content may still draw platform scrutiny independent of matchmaking. This is a policy question (age gate, rating self-classification) that this document flags but does not resolve — it belongs in Phase 2.
- **The Dropbox "come for the tool, stay for the network" transition converts a minority of users even in Dropbox's own case.** There is no guarantee 1:1 burner-chat users convert to Rooms creators; this is why Phase 4 measures rather than assumes.
- **Solo-founder execution risk on Phase 3.** Group crypto work, even reusing existing primitives, is nontrivial; the phased structure exists partly so Phase 3 can be deferred without blocking Phases 0–2, which are the highest-leverage, lowest-effort wins (mostly deletion and audit completion, not new build).
- **Two parallel navigation entry points found in `brnr-mobile` (`App.tsx` and `app/_layout.tsx`)** surfaced during the Section 3 file audit — likely an in-progress Expo Router migration. Not this document's problem to resolve, but it should be resolved (not just have matchmaking removed from both) before Phase 3 adds a third screen type to whichever is canonical.

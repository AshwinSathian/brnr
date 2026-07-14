# BRNR — Trust & Safety / Compliance Baseline
## Post-Mortem Remediation Plan — for Relaunch After Failed Investment Bid

**Status:** DRAFT — for founder review
**Author:** External T&S / Compliance review (retained engagement)
**Scope:** What BRNR needs to be defensible on safety and legal grounds once Random Chat is decommissioned. Does not cover product strategy for the removal itself (separate workstream), hosting/infra, app-store enrollment timing, or monetization.
**Companion docs:** [`docs/appstore-listing.md`](../appstore-listing.md), [`docs/appstore-submission-checklist.md`](../appstore-submission-checklist.md), [`docs/privacy-policy.md`](../privacy-policy.md), [`docs/external-security-audit-scope.md`](../external-security-audit-scope.md)

---

## 1. Executive Summary

The investment bid failed because BRNR's shipped configuration matched, feature-for-feature, the fact pattern that ended Omegle: an algorithm pairing anonymous strangers, zero reporting or blocking infrastructure, a server architecturally unable to see content, and a 4+ rating claiming "no objectionable content" over a chat surface. Once Random Chat is removed, BRNR's remaining shape — two (or a small, bounded number of) people who already know each other and exchanged an out-of-band code — is categorically different. *A.M. v. Omegle*'s liability theory targets algorithmic stranger-selection as a product defect; it does not reach a tool that only connects people who already chose each other, any more than it reaches Signal or WhatsApp. That distinction is real, but it is not a total exemption: known-party abuse (harassment, illegal content between consenting parties, minors using the app at all) still needs a floor, and several 2026 regulatory regimes trigger on age rating and app-store category regardless of pairing mechanism.

The recommended posture has three legs, sized to what a solo founder can build and maintain — not what a Meta-scale trust-and-safety team would build:

1. **A real client-side report flow**, replacing today's stub (`ChatEvents.ReportConcern` in `brnr-api/src/chat/chat.gateway.ts`, which only records a category enum + timestamp) with a Signal-style *voluntary plaintext forward*: the reporting device, and only the reporting device, chooses to send a bounded window of its own already-decrypted messages to the server at report time. This never touches the encryption protocol and is the only model proven compatible with genuine E2EE at solo-team scale.
2. **A session-scoped, not identity-scoped, block model**, since BRNR has no persistent identity to block. Blocking becomes local device policy applied to a *chat code*, plus a server-side rendezvous freeze so that code can't be rejoined for the rest of its TTL.
3. **An honest 17+/Mature rating plus explicit no-stranger-pairing disclosures**, which exits BRNR from Apple's Guideline 1.2 anonymous-chat scrutiny and reduces exposure under "likely accessed by children" triggers — while being transparent that this cannot satisfy laws demanding account-level age *verification*, which is incompatible with "no accounts" by design.

This is sufficient because it matches what comparable small E2EE teams (Signal, SimpleX) actually ship, is coherent with what the post-Omegle case law actually holds (the *pairing*, not the *encryption*, creates liability), and closes every store-policy gate that applies to a code-invite chat surface. It is not overbuilt (no server-side scanning, no moderation team, no mandatory ID verification) and not underbuilt (it doesn't just delete Random Chat and call the job done — the failure mode investors flagged).

---

## 2. Research Findings

### 2.1 Message franking — and why it's the wrong tool for BRNR

Facebook Messenger's "Secret Conversations" pioneered **message franking**: sending ciphertext carries a cryptographic *commitment* to the plaintext, co-signed by the server as relay, so that if the *recipient* later reports the message, the server can verify — without ever having been able to read it at send time — that the disclosed plaintext really was what was sent. The formal treatment is Grubbs, Lu & Ristenpart's ["Message Franking via Committing Authenticated Encryption"](https://eprint.iacr.org/2017/664) (CRYPTO 2017), introducing *compactly committing AEAD*. Facebook's original AES-GCM scheme was later broken by an "invisible salamander" attack — a malicious sender could craft ciphertext that decrypts to different plaintexts depending on which key material verifies it — fixed by the faster, provably-committing "encryptment" primitive in [Dodis, Grubbs, Ristenpart & Woodage, "Fast Message Franking"](https://cs.nyu.edu/~dodis/ps/encryptment.pdf) (CRYPTO 2018).

Franking requires purpose-built AEAD wired through the entire send path and server-side commitment bookkeeping (BRNR's X3DH + Double Ratchet stack via `@brnr/crypto` is not natively committing). It took a Meta security team years to get right, and still needed a second published fix — it is the *maximum* end of the design space, not minimum-viable for a solo founder. BRNR doesn't need franking's non-repudiation guarantee (proof to a third party of what was sent); it needs the cheaper guarantee that a recipient can voluntarily hand the server enough context to act. That's Signal's model.

### 2.2 Signal / WhatsApp: voluntary client-side forwarding, not server decryption

Signal and WhatsApp implement "report" as a client-side feature: the reporting device — which already holds the plaintext, being the recipient — bundles the reported message plus a few preceding messages and metadata, and transmits that bundle voluntarily over a channel separate from message transport. The server never decrypts anything; it receives only what the reporter's own client chose to disclose. Signal added one-click report-and-block from the message-request screen for this reason ([Signal now lets you report and block spam messages](https://www.bleepingcomputer.com/news/security/signal-now-lets-you-report-and-block-spam-messages/)). This requires zero changes to the wire protocol or trust model — it's a UI feature layered on plaintext state that already exists on the reporting device — which makes it the right fit for BRNR.

Academic work continues trying to close the gap between franking's guarantees and Signal's simplicity — e.g. threshold/anonymous complaint-aggregation schemes that let a server act only once multiple, cryptographically-unlinkable reports accumulate ([Anonymous Complaint Aggregation for Secure Messaging](https://www.researchgate.net/publication/381874569_Anonymous_Complaint_Aggregation_for_Secure_Messaging)). These are research-stage and unshipped at BRNR's scale — a future option, not a v1 requirement.

### 2.3 Apple's abandoned on-device CSAM detection (2021–2022)

Apple announced NeuralHash in August 2021 — on-device perceptual hash-matching against known-CSAM hashes before iCloud upload, designed so Apple itself never saw plaintext images, only match signals. It was killed by December 2022 ([Apple abandons controversial plan to check iOS devices and iCloud photos for child abuse imagery](https://www.cnn.com/2022/12/08/tech/apple-csam-tool)). Two failures drove the reversal: **technical** — researchers reverse-engineered the leaked model and produced hash collisions within hours ([Apple's CSAM detection tech is under fire — again](https://techcrunch.com/2021/08/18/apples-csam-detection-tech-is-under-fire-again/)); and **structural** — the core objection was never that detecting CSAM is bad, but that any client-side scanning infrastructure, once built, is a general-purpose surveillance capability a government can compel to be repointed at a different hash database. Apple effectively conceded this, stating it could not build the system without creating "new threat vectors" — despite full hardware/software control and unlimited resources.

**Implication for BRNR:** if Apple couldn't ship client-side scanning without creating a backdoor, a solo-founder team has no business attempting anything in that design space. This confirms the founder's "no server-side scanning/backdoors" constraint is not just a values choice — it's the empirically correct engineering choice.

### 2.4 Age-verification landscape and the no-accounts conflict

Several regimes now push age assurance to the *device/app-store* level, the only model compatible with no-accounts:

- **Apple's Declared Age Range API** lets a developer request an age-category signal from the OS — no date of birth, no PII — asserted by the App Store account, not by BRNR. From **February 24, 2026**, Apple blocks 18+-rated downloads in Australia, Brazil, and Singapore absent age confirmation; Utah age-category sharing activates for new Apple Accounts from **May 6, 2026** ([Apple rolls out age verification tool](https://thehill.com/policy/technology/5755692-apple-declares-age-api/); [Apple updates Declared Age Range API for national, state-level age assurance laws](https://www.biometricupdate.com/202602/apple-updates-declared-age-range-api-for-national-state-level-age-assurance-laws)). This is the mechanism BRNR should integrate against — it pushes verification burden to Apple/Google rather than BRNR running its own KYC.
- **US state "App Store Accountability Acts"**: Texas is in effect now (post–Fifth Circuit ruling); Utah's HB 498 amendment leans more on app-store signals over independent developer verification; Alabama's HB 161 takes effect January 1, 2027; Louisiana's was delayed to July 1, 2027 ([Comparing Enacted App Store Accountability Acts](https://fpf.org/blog/comparing-enacted-app-store-accountability-acts/); [Key Developments With State App Store Accountability Acts](https://www.wiley.law/alert-Key-Developments-With-State-App-Store-Accountability-Acts-as-Texas-Act-Takes-Effect)). These laws' obligations attach at the app-store level first; BRNR's obligation is to *read and honor* the signal Apple/Google already computed, not independently verify age — which "no accounts" can still do.
- **UK Online Safety Act**: illegal-content duties enforceable since **17 March 2025**; the first Protection of Children Codes came into force **25 July 2025**, requiring non-connected accounts be unable to message children; penalties up to **£18M or 10% of global turnover** ([UK Online Safety Act: Protection of Children Codes come into force](https://www.whitecase.com/insight-alert/uk-online-safety-act-protection-children-codes-come-force)). Aimed squarely at stranger-contact risk — a code-invite app where a child would need to be handed a code out-of-band is a different shape, but the Codes have no clean invite-only carve-out. **Residual, not eliminated, risk** (§7).
- **EU DSA minors guidance**, published **14 July 2025**, expects active moderation and easy reporting for platforms "accessible to minors," with an explicit **carve-out for micro and small enterprises** ([Commission publishes guidelines on the protection of minors](https://digital-strategy.ec.europa.eu/en/library/commission-publishes-guidelines-protection-minors)). BRNR plausibly qualifies today; the guidance is non-binding-but-persuasive, so don't treat the exemption as permanent.

### 2.5 App Store / Play Store requirements once Random Chat is gone

Apple updated Guideline 1.2 in **February 2026** to explicitly fold "Chatroulette-style experiences, random or anonymous chat" into UGC rules, permitting removal without prior notice ([Random or anonymous chat apps no longer welcome on the App Store](https://9to5mac.com/2026/02/06/apple-says-random-or-anonymous-chat-apps-no-longer-welcome-on-the-app-store/)). This makes the decommission non-optional — but 1.2 is a general UGC provision, not anonymous-chat-specific: **any app with UGC, including 1:1 messaging, must still implement report, block, published enforcement contact info, and timely action on reports.** BRNR's listed contact (`mailto:ashwinsathyan19@gmail.com`) must be actively monitored, not decorative.

Google Play's UGC policy is mechanically identical and more explicit: *"UGC features that enable 1:1 user interaction with specific users (such as direct messaging) must provide an in-app functionality for blocking users"* ([User Generated Content — Play Console Help](https://support.google.com/googleplay/android-developer/answer/9876937?hl=en)), plus in-app reporting for both content and users. **Report + block is mandatory for BRNR's 1:1 code-invite shape regardless of Random Chat's removal** — this is baseline UGC policy, not stranger-chat-specific policy, and was already a gap before the investor conversation.

### 2.6 Legal precedent: pairing-algorithm liability vs. opt-in E2EE liability

Judge Mosman's July 2022 order in *A.M. v. Omegle* denied Section 230 immunity because the claim targeted **product design** — the algorithm's choice to pair an adult with an 11-year-old — not third-party content: Omegle "could have satisfied its alleged obligation... by designing its product differently — for example, by designing a product so that it did not match minors and adults" ([Omegle Denied Section 230 Dismissal](https://blog.ericgoldman.org/archives/2022/07/omegle-denied-section-230-dismissal-am-v-omegle.htm)), echoing the Ninth Circuit's *Lemmon v. Snap* reasoning. This theory requires an affirmative algorithmic matching decision. **BRNR post-decommission makes no matching decision at all** — a human decides, out of band, who to hand a code to — the same posture as Signal, WhatsApp, and iMessage, none of which have faced a pairing-theory claim, because there is no pairing to sue over.

Where E2EE platforms *have* faced pressure is different in kind: Meta/WhatsApp is defending suits (Texas AG, May 2026; a parallel federal class action) alleging its "not even WhatsApp can read your messages" claim was false due to contractor access for "moderation and safety review" ([WhatsApp Encryption Claims Under Fire](https://www.techtimes.com/articles/317065/20260523/whatsapp-encryption-claims-under-fire-texas-sues-meta-saying-33-billion-users-were-misled.htm)) — a marketing-accuracy risk, not a pairing risk. Telegram's Pavel Durov was arrested in France in 2024 over insufficient moderation of illegal-content distribution that Telegram's own design (non-default-E2EE, large searchable public channels) actively enabled — closer to Omegle's "design enables harm" theory than to Signal's. **Takeaway:** never claim stronger privacy guarantees than the architecture delivers, and keep the product free of any server-side matching or discovery mechanism beyond direct, user-initiated code sharing.

---

## 3. The E2EE-Compatible Reporting/Blocking Design

### 3.1 Report flow (client-side, Signal-model)

**Trigger:** "Report" from the chat header or message long-press menu, mobile + web.

1. The reporting client assembles a **report bundle**: the flagged message(s) plus up to the last 20 messages (or 10 minutes, whichever is smaller) of that chat's already-decrypted local history, plus local metadata (chat code, approximate session duration, device platform, selected category).
2. The user previews exactly what will be sent before confirming — non-negotiable; this is what makes it voluntary disclosure rather than surprise surveillance.
3. On confirm, the bundle goes over a channel distinct from normal message transport (not tunneled through the E2EE pipe) to a new endpoint. Today's `ChatEvents.ReportConcern` (`brnr-api/src/chat/chat.gateway.ts:1316`) only writes `{category, reportedAt}` to a 7-day Redis list — not evidentiary or actionable. Treat it as anti-abuse scaffold to build the real bundle-upload endpoint alongside, not the reporting feature itself.
4. The server stores the bundle encrypted-at-rest against a report ID, retained ~30 days for founder review and potential law-enforcement referral, then auto-purged.

**What never happens:** the server never decrypts anything from the *non-reporting* party, never gains standing decryption capability for future messages, and the reported party's device is never queried. This is single-sided, voluntary, and after-the-fact by construction — no standing scan, no hash database, no automatic evaluation of anyone who hasn't affirmatively chosen to disclose, which is exactly what keeps it out of the client-side-scanning failure mode §2.3 warns against.

**Rate limiting:** the existing `wsAllow` gate (3/hour) protects the current stub from spam; re-tune once bundles carry real payload weight — e.g. 3/day per device, since legitimate use is rare.

### 3.2 Blocking without persistent identity

BRNR has no account, no stable user ID, no cross-chat identity graph — "block this person" has no referent. The only durable object is the **chat code** (and, within a session, ephemeral session keys). Two layers:

1. **Local device block-list** (client-side, persistent, never synced): blocking stores a local hash of that chat's code on-device. If the same code is re-entered, the client refuses to rejoin and shows "You blocked this chat" — zero server involvement, works even if the server never learns a block happened.
2. **Server-side rendezvous freeze** (session-scoped, TTL-bound): since a chat code is already TTL-bound (`MESSAGE_TTL_SEC` in `@brnr/contracts`), blocking also marks the rendezvous record frozen for its remaining TTL, refusing new joins and force-disconnecting anyone but the blocker. Code-based, not identity-based — it expires with the code, exactly like everything else in BRNR. Nothing needs "unblocking" later.

This answers "how do you block someone with no persistent identity" honestly: you can't block a *person* in a system that deliberately doesn't know who a person is across sessions — but you don't need to, because the abuse vector that matters (an unwanted contact holding your current code) is fully addressed by freezing that code. If the same bad actor obtains a *new* code from the same victim later, that's a new act of trust the victim extends — a human decision, not a gap in the block model.

### 3.3 What this does not solve

- Someone determined to harass a past contact (e.g., over SMS: "let's talk on BRNR again") can generate a fresh code and ask the victim to join. Blocking degrades to "the victim declines the new invite" — inherent to no-persistent-identity architecture, and should be stated as a known limitation in the privacy policy and settings UI, not hidden.
- Report bundles are only as good as what the reporting device retained locally; if BRNR's ephemeral retention already purged the flagged content before reporting, there's nothing to bundle. Recommend surfacing "Report" as persistently visible during an active session, and considering (product call, not this doc's) whether panic-wipe should prompt "report before wiping?"

---

## 4. Age Posture and Regulatory Strategy

**To be precise about what "age verification" means here, since this is easy to over-read:** nothing in this document proposes age *verification* in the ID-check/KYC sense — that would require persistent accounts to attach a verified age to, which is incompatible with "no accounts" by design and was never on the table. Removing Random Chat removes the specific liability (Apple's named anonymous-chat guideline clause, the *A.M. v. Omegle* pairing-algorithm theory, the sharpest edge of "stranger contact" framing in UK OSA) — but it does not remove the need for the lighter-weight layer below, because that layer's triggers are **generic to any UGC/messaging app**, not specific to stranger-pairing: Apple's and Google's own age-*rating questionnaires* push any free-text messaging capability above 4+ regardless of how participants find each other, and Google Play's UGC policy mandates report/block for any 1:1 direct-messaging app independent of discovery mechanism. So: no verification, ever, by design — but yes to rating, disclosure, and an advisory signal, and that would be true even in a world where Random Chat had never existed.

**Recommendation: rate BRNR 17+ (Apple) / Mature 17+ (Google Play), not 4+.**
- Rewrite `docs/appstore-listing.md`'s Age Rating Questionnaire: BRNR is an unmoderated (server-can't-read-content) UGC messaging app; both stores' questionnaires push any messaging capability toward 12+/16+ minimum, so BRNR should self-select 17+/Mature rather than argue for a lower tier.
- Add explicit **User Generated Content** content-descriptor disclosure, required by both stores for free-text messaging apps — never disclosed today.
- Integrate **Apple's Declared Age Range API** as a launch-time signal check (advisory, not an account gate BRNR doesn't have). Where the OS reports a minor in a jurisdiction requiring enforcement (§2.4), block the 17+-rated app for that session — matching what Apple's own platform enforcement increasingly does automatically anyway.
- Ship a **first-launch disclosure**: "BRNR is rated 17+. It has no age verification of its own — anyone with the app can start an encrypted chat. Do not use this app if you are under 17." Not a substitute for platform gating, but it closes the "the app never told anyone" gap that compounds liability.

**What this does and does not exit BRNR from:**
- **Mitigates:** Apple Guideline 1.2 anonymous-chat scrutiny (no pairing mechanism to scrutinize); DSA minors guidance's strictest expectations (likely-qualifying micro-enterprise, further helped by 17+ rating); the specific *A.M. v. Omegle* theory (no algorithmic matching).
- **Does not exit:** UK OSA Protection of Children Codes — these turn on whether a service is "likely to be accessed by children" in practice, not solely on self-declared rating, and Ofcom has shown it will enforce (active age-check enforcement as of December 2025). A 17+ rating helps the analysis but is not a safe harbor. **Real residual risk specific to the UK market** — see §7.
- **Does not exit:** US state App Store Accountability Acts once an available age-category signal indicates a minor — the verification burden shifts to the stores, but BRNR must still *honor* the signal once integrated. Failing to act on an available signal is itself a gap.

---

## 5. App Store Compliance Checklist (pass/fail gates for resubmission)

- [ ] Random Chat / matchmaking fully removed — no `matchmaking` events, screens, or Redis queue references in a shipped build (`grep -r matchmaking brnr-mobile/src brnr-web/src brnr-api/src`).
- [x] In-app **Report** implemented per §3.1 (bundle-preview-confirm), reachable from every active chat, mobile + web. *(2026-07-14 — `ReportSheet`/`ReportModal`, preview snapshotted on open and sent verbatim on confirm.)*
- [x] In-app **Block** implemented per §3.2 (local block-list + server-side code freeze), reachable from every active chat. *(2026-07-14 — `POST /chats/:chatId/block` freezes the rendezvous; local `sha256(chatId)` block-list mobile + web.)*
- [ ] **Published, monitored contact channel** for enforcement (`mailto:ashwinsathyan19@gmail.com`) with a committed response practice (recommend: actioned within 5 business days, documented internally).
- [ ] **Age rating updated to 17+/Mature 17+** in App Store Connect and Play Console, UGC/messaging descriptors enabled.
- [ ] `docs/appstore-listing.md` rewritten: rating questionnaire, description copy (remove anything implying moderation-free = safe; add 17+ disclosure), no residual "no objectionable content" claims.
- [ ] **First-launch age/content disclosure** shipped, gating chat creation/join on both mobile and web.
- [ ] `docs/privacy-policy.md` updated to precisely describe the report-bundle mechanism — accurate enough to survive the scrutiny WhatsApp currently faces over encryption-marketing claims (§2.6).
- [ ] Store screenshots/copy audited for leftover stranger-matching depictions (`docs/screenshots/`, `appstore-listing.md`).
- [ ] **Apple Declared Age Range API** integrated as an advisory/enforcement signal — required for Australia/Brazil/Singapore storefronts, recommended globally.

---

## 6. Phased Action Plan (ordered by dependency)

**Phase 0 — Prerequisite** (owned by the decommission workstream, tracked here as a gate): Random Chat / matchmaking fully removed from `brnr-mobile`, `brnr-web`, `brnr-api`, including Redis queue infra and matchmaking contracts. *Exit:* zero references in a grep sweep. Report/block UX shouldn't be built against a chat surface that's about to change shape.

**Phase 1 — Report/Block foundation — ✅ DONE (2026-07-14)** (engineering-owned; this doc specified requirements, `03-engineering-architecture.md` §4/E1 has the implementation record): real report-bundle endpoint and flow (§3.1) shipped alongside the existing, untouched `ReportConcern` stub; local block-list + server-side code-freeze (§3.2) shipped. *Entry:* Phase 0 done. *Exit:* report and block functional on mobile + web — ✅; bundle-preview UX reviewed for honesty — ✅ (preview is snapshotted on open and is the literal payload sent, both platforms); rate limits re-tuned — ✅ (3/day report, 10/hour block, corrected to the `@nestjs/throttler` v6 millisecond `ttl` unit).

**Phase 2 — Age posture and disclosures**: age ratings, store listings, first-launch disclosure, privacy-policy language (§4, §5). *Entry:* none — can run parallel to Phase 1. *Exit:* all §5 items green.

**Phase 3 — Declared Age Range integration**: wire the API as an advisory signal at launch. *Entry:* Phase 2's 17+ rating shipped. *Exit:* signal read and acted on for currently-enforcing jurisdictions (§2.4); documented decision on global vs. jurisdiction-by-jurisdiction gating.

**Phase 4 — Resubmission**: full store resubmission via the updated `appstore-submission-checklist.md`. *Entry:* Phases 0–3 done, §5 fully green. *Exit:* accepted by both stores under the new rating/category with no 1.2/UGC flags.

Once Phase 4 exits green, mark this document done and archive it; §7 residuals move to a standing risk register rather than an open action item, since they aren't resolvable by engineering work alone.

---

## 7. Open Questions / Residual Risk

- **UK Online Safety Act exposure is not fully closed.** "Likely accessed by children" is a factual determination Ofcom can make regardless of self-declared rating — nothing stops a child receiving a code from another minor. No engineering fix closes this without account-level identity verification, which conflicts with "no accounts." A real, acknowledged tension, not a solved problem.
- **Report-bundle evidentiary value depends on the reporting device's local retention window.** Ephemeral-by-design retention (gone on app close, panic wipe) directly limits what a victim can report after the fact — the sharpest tension between "ephemeral" and "reportable." Treat as a UX-timing problem (report affordance visible *during* the live session) rather than a retention-policy problem, to avoid diluting the ephemerality promise.
- **Small-group chat**, if product lands there, reopens part of this analysis — §3's block/report design assumes 1:1 or small bounded groups; a discovery/invite-link mechanism added later would weaken the code-freeze block model's guarantees.
- **No moderation team exists or is planned**, by design — this assumes founder-reviewed reports at low volume. If report volume exceeds one person's capacity within the self-imposed SLA (§5), that signals the product scaled past what this model supports, and the model itself — not just staffing — should be revisited.
- **Marketing-copy accuracy is an ongoing risk, not a one-time fix.** Every future feature or copy change should be checked against what the architecture actually guarantees, given the current legal climate (WhatsApp/Meta litigation, 2026). Add this as a standing check on any future `appstore-listing.md` or in-app copy change, not just this relaunch.

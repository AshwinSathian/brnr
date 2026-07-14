# BRNR — Brand Identity Relaunch
## External Brand Identity Engagement — for Founder Review

**Status:** v3 — supersedes v2 (Fade rejected: live same-concept collision on Google Play) and v1 (Cinder rejected: near-homophone collision with Tinder). Name is settled as Cairn; this version is the full system buildout.
**Mandate source:** Founder's office, per `01-product-strategy.md`; brand mandate is full-stack (name, color, type, UI/UX, voice) with one constraint: "the only thing holy to us is the idea of ephemeral, secure, encrypted chats."
**Companion docs:** [`01-product-strategy.md`](01-product-strategy.md) (product scope this brand serves), [`02-trust-safety-compliance.md`](02-trust-safety-compliance.md) §3, §5 (report-bundle mechanism that bounds what brand copy may claim), [`../design-v2-plan.md`](../design-v2-plan.md) ("Ember Glass" — design system this document replaces the metaphor-bound layer of), [`00-OVERVIEW.md`](00-OVERVIEW.md) (master plan — **stale on this topic, see §8**)

---

## 1. Executive Summary

**The name is Cairn.** A cairn is a human-stacked pile of stones marking a trail waypoint or rendezvous point — built deliberately by whoever needs it, meant to be found once, then left to be reclaimed by weather and the next traveler. That precisely describes what this product does: two people who already agreed to meet leave a marker (a chat code), use it to find each other, and then it is not maintained — no account preserves it, no server retains it, no history follows either party away. The brand thesis follows the metaphor rather than decorating it: Cairn is a product about **wayfinding** — a purposeful, human, temporary act of marking a place to meet — distinct from both the old combustion register (ember → cinder → ash, something consumed) and the evaporation register this round's research confirms is entirely mined out (Vanish, Vapor, Wisp, Mist, Void, Husk, Quiet, Hush, Blip, Drift, Wake, Cove, Threshold, Enclave — all live collisions, catalogued below). It is also the more *honest* metaphor for what the product guarantees: a cairn does not vanish, it is simply not tended, and any single stone can be deliberately kept by a traveler who chooses to — mapping exactly onto the report-bundle mechanism (§5, from `02-trust-safety-compliance.md` §3): nothing erased by force, nothing retained by default, always a participant's choice to keep their own record.

**The naming process, honestly.** Round 1 (v1) recommended Cinder, checking only same-category collisions, and missed that Cinder is one letter and one phonetic beat from Tinder. Round 2 (v2) added a mandatory cross-category layer, passed Fade through both, then a live search found a shipping "Fade" app on Google Play with the identical pitch plus a copycat ("FADE: Nothing Lasts Forever"), and found runner-up Dusk colliding with three live chat/dating apps. Each failure was a check the process hadn't yet learned: v1 missed phonetic collision, v2 missed that "does a live app occupy this exact concept" needed checking as hard as spelling. The compounding lesson — search the concept, not just the string, in every register the candidate belongs to — is why the entire evaporation/disappearing semantic field, not just the rejected words, was ruled out before Cairn was proposed, and why this document treats that ledger as settled rather than re-verifying it.

---

## 2. Research Findings

### 2.1 Cairn-specific due diligence (this round's required deeper pass)

The same-category check (messaging/chat/privacy/dating) already ran clean in prior passes, with only two adjacent hits (a hiking-safety-tracker app, a macOS utility). This round went broader: software/tech/startup contexts generally, and cryptography/security-audit specifically, since that's the register BRNR's launch audience (Hacker News, r/privacy, r/selfhosted, per `05-growth-distribution.md`) will judge the name in.

**What exists, none of it competing:** **Cairn Applications**, waste-hauling logistics SaaS acquired by Solen Software Group ([Yahoo Finance](https://finance.yahoo.com/news/solen-software-group-acquires-cairn-131500350.html)); **Cairn Software**, healthcare revenue-cycle analytics ([Capterra](https://www.capterra.com/p/10048303/Cairn/)); **CairnOpen**, a French research institute's energy-simulation tool ([GitHub](https://github.com/CEA-Liten/CairnOpen)); **Cairnstack Software** and **Cairn Advisory**, small API/consulting shops — none sharing BRNR's category or audience.

**Two low-not-zero hits worth naming plainly:** a small self-titled security product, "Cairn — Security you can rest on" (endpoint/cloud/identity threat detection), hosted at a bare Vercel preview URL with no custom domain — a strong signal of an early, unlaunched project, but close enough to BRNR's register that a quick search could momentarily conflate the two; and `cairn-dev/cairn` on GitHub, an open-source coding-agent tool — no company behind it, but exactly the kind of repo an HN reader might recognize. A direct search for "Cairn" plus privacy/messaging/chat on Hacker News returned no prior Show HN or discussion threads in this category ([news.ycombinator.com](https://news.ycombinator.com/)).

**Verdict:** nothing here is moderately known, funded, or recognized in BRNR's category, or likely to cause a launch-day mix-up — both hits read as "another word someone else also used," the bar Cairn already cleared twice against harder collisions. Proceed; log both as residual, not blocking, in §8.

### 2.2 Wayfinding visual language — grounding the palette in precedent, not intuition

Outdoor/trail signage consistently avoids flat institutional gray: park wayfinding overwhelmingly uses white or cream text on **warm brown** (routed cedar, redwood, Corten-steel), because warm wood/weathering-steel tones read as natural, not municipal — and each trail in a network gets its own accent color at the trailhead while the system stays coherent ([American Trails](https://www.americantrails.org/resources/wayfinding-signage-design-principles-guidelines-and-examples), [Pannier Graphics](https://www.panniergraphics.com/blog/national-park-sign-guide-interpretive-signage)). Leading trail-navigation apps push the same instinct further, toward a *living* accent rather than a static "brown sign": **AllTrails** pairs deep forest green with a vibrant lime specifically to avoid reading as "just another single-green outdoor app" ([Logotyp.us](https://logotyp.us/logo/alltrails/)); **Gaia GPS**'s identity renders its mountain-through-map-layers glyph in "the deep, rich green palette of a mountain pine forest with bright green accents of freshly budding evergreen needles" ([Alphateck](https://www.alphateck.com/project/gaia-identity)). The consistent finding: **warmth plus one living accent is what keeps "stone/trail" from reading as cold or institutional — flat gray is the weakest execution, and no credible precedent uses it as a primary surface color.** Mineral-palette research confirms stone spans far past gray — warm creams, taupe, terracotta, gold-veined travertine alongside cool slate and blue-gray granite, built as depth *within* one family, not neutral gray ([USMarble](https://www.usmarble.com/uncategorized/transform-your-space-with-natures-stone-color-palette/), [The Color Palette Studio](https://thecolorpalettestudio.com/blogs/color-palettes/natural-opulence-a-mineral-inspired-color-palette)). §4 applies this: the palette stays warm-rooted (already true of `design-v2-plan.md`'s near-black surfaces) and adds one warm mineral accent plus one living, lichen-derived accent — not a slide into gray.

### 2.3 Naming/voice precedent for wayfinding-as-metaphor in tech

The wayfinding metaphor has thin but real precedent, clustered in B2B. **Waypoint** belongs to PTC's industrial AR software (technician-movement capture, service documentation — [PTC](https://www.ptc.com/en/news/2018/ptc-provides-industrial-companies-clear-path-to-value-with-augmented-reality)) — available in spirit, no consumer-privacy baggage. **Trailhead** is Salesforce's developer-learning platform — strong association, but enterprise SaaS education, a different category (never a candidate here; Cairn was chosen for the stone/marker image, not the trail-entry image). **Landmark** shows up mostly as a literal signage-vendor name. The pattern: this metaphor family skews enterprise, not consumer — favorable, since Cairn enters with none of the noise that saturated the evaporation family after a decade of "ephemeral app" founders converging on it. The visible pitfall, from how outdoor-brand copy tends to drift (AllTrails/Gaia GPS), is over-committing to adventure-lifestyle voice — "basecamp," "blaze a trail," "happy trails" — when the metaphor should inform mechanism language only. §5 makes this an explicit do-not-say item.

---

## 3. Name Rationale

Cairn fits the thesis on four specific points, not just as a pleasant word:

1. **No algorithmic pairing, ever — the metaphor enforces it.** A cairn is built by a person, for a person, at a place they both already intend to be. There is no such thing as an automatically-generated cairn; the image is structurally incompatible with the Random Chat / stranger-matching failure mode `01-product-strategy.md` §3 and `02-trust-safety-compliance.md` §2.6 spent an entire document removing. Fire and evaporation carried no such discipline — anything can burn or evaporate, matched or not.
2. **Temporary by weathering, not by force.** The old ember→cinder→ash arc describes consumption; the evaporation family (Vanish, Fade, Mist) describes erasure. A cairn describes **neither** — something simply not maintained, naturally reclaimed. This is the most honest metaphor for BRNR's actual architecture: content is never retained by the server (nothing to erase), and any participant can choose to preserve their own copy via the report-bundle mechanism (§5) — exactly like a traveler pocketing one stone before moving on. No prior candidate, in any round, mapped this precisely onto what the report-bundle honesty constraint requires.
3. **A real, ownable, un-mined word.** Cairn has a specific, singular meaning (unlike "fade" or "drift," diluted by a dozen everyday uses) and, per the settled research, is the one candidate across three rounds clean against every messaging/chat/dating/privacy collision check and every major-brand phonetic check.
4. **A positioning story free of overclaiming.** "Cairn" never has to promise an outcome ("gone," "vanished," "erased") the architecture can't guarantee — only a mechanism (a marker, left temporarily, then not maintained), exactly the naming-register discipline `02-trust-safety-compliance.md` and both prior rounds require.

### Rejection ledger (for the record; full detail in prior-round documents, superseded by this file)

| Round | Name | Fatal issue |
|---|---|---|
| v1 | Cinder | Near-homophone/one-letter collision with Tinder (global dating brand) |
| v2 | Fade | Live, same-pitch "Fade" app on Google Play (ephemeral posts vanish in 24h) + copycat "FADE: Nothing Lasts Forever" |
| v2 runner-up | Dusk | Collides with ≥3 live chat/dating apps ("Dusk AI," "Dusk: Video Speed Dating," "Dusk – Play, Talk, Hang Out") |
| Pre-v3 sweep | Vanish, Vapor, Wisp, Mist, Void, Husk, Quiet, Hush, Blip, Drift, Wake, Cove, Threshold, Enclave | Confirmed live collisions in chat/messaging/dating/privacy categories — entire evaporation/vanishing semantic field ruled out |
| **v3** | **Cairn** | **Clean across two independent verification passes plus this round's deeper software/security/HN-audience-specific pass (§2.1). Only category-adjacent hit: hiking-safety-tracker app (different category).** |

---

## 4. Visual Identity Direction

**One-line direction: warm stone in shadow, one sunlit mineral accent, one living lichen accent — wayfinding, not hiking-app green, not gray.**

**Retire the fire metaphor's color logic, keep its warmth.** `design-v2-plan.md`'s five-level dark surface system (`void`/`base`/`surface1-3`) is already warm near-black, not cold blue-black — "stone in shadow at dusk" and "warm charcoal that used to glow orange" are nearly the same hue family, so this transfers directly. Only the *reason* for the warmth changes — ember afterglow becomes sun-warmed granite after dark — with a light nudge away from anything still reading ember-orange toward neutral warm slate-brown.

**Palette.**
- **Waymark ochre** (primary accent, replaces `ember`/`emberMid`/`emberDeep`): muted, sun-warmed gold, direction `#C9A227`–`#A8841E` — lichen-crusted granite catching late light, not corporate yellow. Used exactly where ember was used: CTAs, wordmark accent, "marker placed" confirmation moments.
- **Lichen sage** (new secondary accent, direct replacement for v2's "fade to transparent"): muted green-gray, direction `#6E7F5C`–`#57654A`, used only for **reclaim states** — TTL countdown, panic wipe, session end (see motion, below) — the color a marker shifts toward while weathering back into the landscape, never used as chrome or CTA color.
- **Indigo security color:** unchanged (`#4040CC` dark / `#3030AA` light) — already WCAG-validated, already E2EE-only per `design-v2-plan.md` Color Rule 2, metaphor-neutral enough to need no rework.
- **Text hierarchy:** keep the four-level structure, shift hue from warm-ember-white toward warm limestone-white (`text1` toward `#F2ECE4` rather than `#F5EDE8`) — a near-identical value; re-run `contrast.ts` against the new pairs before shipping (Phase B).

**Typography.** Carry forward the extrabold, single-color, no-gradient wordmark discipline both prior rounds ratified (Signal, Session, Threema lead with type, not a symbol) and the existing Plus Jakarta Sans typeface — neither is metaphor-bound. "cairn," lowercase, tight tracking: four letters, symmetric weight, nothing to mispronounce, short enough to sit next to a small glyph without crowding.

**Logo/wordmark concept — reasoned the way v1/v2 reasoned about fire iconography.**
- *Literal stacked-stone glyph:* rejected as primary mark — at small sizes it reads as generic hiking-app iconography or degrades to an ambiguous blob, the same legibility failure v1 flagged for literal flame icons.
- *Abstracted geometric mark* (a single asymmetric form — three offset, decreasing-width rounded shapes suggesting a silhouette without literal texture, in the spirit of how Gaia GPS reduced a photographic mountain to a clean glyph): **recommended for app-icon/favicon only.** Avoid compass needles, boot prints, or trail-blaze marks — all read as generic outdoor/GPS-app.
- *Wordmark-only in-product* (v1/v2 precedent): **recommended as the primary mark** — the stone-stack glyph stays scoped to icon contexts, exactly as v2 scoped its "dissolving dot" glyph.

**Motion — two signature moments, replacing the ember `celebrate` spring and v2's flat opacity fade.**
1. **Placing a marker** (replaces `celebrate`; fires on first secure session established — no "match found" event remains in the product per `01-product-strategy.md`). The old spring (`speed: 14, bounciness: 14`) was tuned for a bounce, right for "found a match," wrong for "set a stone down." The new preset should feel like weight settling — one small overshoot then a firm, damped stop, directionally `speed: 18, bounciness: 5` — slower and heavier than `confirm` (send), still a once-per-session beat under the existing governance rule.
2. **Reclaimed by the landscape** (replaces v2's plain opacity fade for TTL countdown, panic wipe, session end). Drain saturation first — content shifts toward lichen sage over the countdown window, then dissolves — so motion reads as weathering, not erasure. Only possible because the palette now has a mineral/living hue to desaturate toward; v2's ember palette had none.

**What to do with "Ember Glass."** Keep everything metaphor-independent: the five-surface structure, spacing scale, border-radius scale, the ten motion-composition rules, duration/easing token values, and the `GlassCard`/`GradientButton`/`MessageBubble`/`StatusRibbon`/`ChatCodeDisplay` component APIs — none of it is fire-specific, all real engineering investment, per v1/v2's own conclusions. Replace only: color token *values* within existing token *names* (`ember`→`waymark`, `emberMid`→`waymarkMid`, `emberDeep`→`waymarkDeep`, same role, no component-logic changes); the two motion presets above; ember-colored iconography (`AnimatedLockIcon` stays indigo); and `docs/design-system.md`'s title, which names the live system "Cinder" (§8 — a separate usage needing its own resolution).

---

## 5. Voice and Messaging

**Positioning statement:** *For people who need to coordinate something sensitive — handing off contact details to a stranger, planning an event with people who don't need a permanent group chat afterward, sharing something once and only once — Cairn is the messaging app that marks the moment and lets the landscape reclaim it: no account, no number, nothing kept after the two of you are done, the same way a trail cairn exists only long enough to show you where to meet, then is weathered back into the mountainside.*

**Tagline (recommended): "Find each other. Leave no trail."** Two short, second-person, mechanism-naming beats — "find each other" names the rendezvous directly, "leave no trail" names the non-retention property honestly. Deliberately phrased as "no *trail*," not a quotation of the outdoor-ethics program "Leave No Trace" — echoing that register for credibility without reusing a named third-party phrase.

**App Store subtitle (30 characters): "Encrypted chats that move on."** Keeps the prior rounds' two/three-beat rhythm, replaces "faded"/"gone" with a wayfinding-native verb.

**Voice principles — carried forward as settled, not re-derived** (v1, reaffirmed v2 §5):
1. **Name the mechanism, not the miracle** — "end-to-end encrypted," "memory-only," "no account," never "completely private."
2. **Calm competence, not activist urgency** — lead with the mundane use case, not surveillance-state framing.
3. **Second person, functional, short sentences.**
4. **No monetization framing anywhere**, per the founder's standing mandate.
5. **Every claim must survive the report-bundle mechanism** (`02-trust-safety-compliance.md` §3.1): say *"only the people in the chat can read your messages,"* never *"no one, not even we, can ever read them"* — the exact overclaim under litigation against WhatsApp (§2.6).

**Do-not-say list.** Carried forward: "completely anonymous," "untraceable," "hacker-proof"/"unhackable," "for activists"/"for whistleblowers" as primary framing. **New, name-specific:** avoid "vanish"/"disappear"/"erase" — the mined-out semantic field this round moved away from, still risking a read of evidence-destruction rather than honest non-retention; never directly quote "Leave No Trace"; avoid adventure-lifestyle voice drift — no "basecamp," "summit," "blaze a trail," "happy trails" — the metaphor licenses mechanism words (marker, waypoint, rendezvous, reclaim), not an outdoor-brand personality; never imply the marker is permanent ("your marker stands," "built to last") — contradicts the ephemerality thesis.

---

## 6. Full-Stack Rebrand Touchpoint Inventory

A fresh repo-wide, case-insensitive grep for `brnr` (excluding `node_modules`, `dist`, `build`, `test-results`, `.git`, lockfiles) returns **166 files, 987 matching lines** — essentially flat against v2's snapshot (991/166), consistent with no major new brnr-referencing work landing since v2. By directory: `brnr-mobile` 389, `docs` 200, `brnr-api` 233, `scripts` 76 *(not broken out separately in v2 — the pre-push-hook/server-setup work from project memory)*, `brnr-web` 102, `brnr-contracts` 71, `brnr-crypto` 30, `observability` 13, plus root files `README.md` (20), `CONTRIBUTING.md` (24), `SECURITY.md` (15), `package.json` (12), `DEVELOPMENT.md` (6), `docker-compose.yml` (6), `MAINTENANCE.md` (3), `CHANGELOG.md` (2).

The six rename categories from v2 hold unchanged; sequencing and file-level detail are fully specified there and not repeated here per the brief's instruction to keep analytical weight on Cairn itself:

1. **Package/workspace naming** — `brnr-api`, `brnr-web`, `brnr-mobile`, `brnr-contracts`, `brnr-crypto`, root; `@brnr/...` import paths throughout.
2. **Mobile app identity** — `app.json`/`app.config.ts` (bundle ID, URL scheme, display name), `src/locales/en.json`, wordmark in `StartChatScreen.tsx`.
3. **Web app identity** — `index.html` `<title>`, `manifest.json` PWA name/short_name, web start-page wordmark, `wrangler.toml`.
4. **Infra/process naming** — `ecosystem.config.js`/`.cjs`, `docker-compose.yml`, `observability/grafana/dashboards/brnr.json`, `observability/prometheus.yml`, `scripts/server-setup.sh`.
5. **Documentation** — `README.md`, `CONTRIBUTING.md`, `SECURITY.md`, `MAINTENANCE.md`, `CHANGELOG.md`, every `docs/relaunch/*.md` sibling, and — newly confirmed this pass — `docs/design-system.md` and `brnr-mobile/README.md`, both of which currently name the *live, already-shipped* design system "Cinder" (warm ember on deep charcoal), a separate real usage from the rejected brand-name candidate of the same word; both need updating alongside the palette work in §4, not just a find-replace of the company name.
6. **Store-facing copy** — `docs/appstore-listing.md`, combined with the T&S-mandated 17+/UGC pass per `02-trust-safety-compliance.md` §5.

**Confirmed clean this pass:** no lingering "Fade" references from v2's own recommendation exist anywhere in the codebase — every hit for the literal word "fade" is the ordinary English word used in animation/transition contexts (`docs/design-v2-plan.md`, `docs/design-system.md`, `brnr-mobile/src/components/ScreenTransition.tsx`, etc.), not the rejected brand name. "Dusk" appears nowhere outside the superseded v2 document itself. v2's own recommendation was never partially applied anywhere in-repo.

**Not in scope to execute here, per the founder's brief:** the live domain (`brnr.ashwinsathian.com`, per project memory), GitHub repository name, and app-store developer-account enrollment.

---

## 7. Phased Action Plan

**Phase A — Name ratification.** *Entry:* this document reviewed. *Exit:* founder signs off on Cairn (name itself is not re-opened per brief; sign-off covers the visual/voice system in this document). Nothing downstream starts before this.

**Phase B — Core identity assets.** *Entry:* Phase A done. *Exit:* wordmark, palette tokens (`ember`→`waymark` family, new `lichen` reclaim-accent, §4) finalized; abstracted stacked-stone app-icon/favicon glyph designed; `theme.ts`/`tokens.ts` updated; `contrast.ts` re-validated against the new palette explicitly.

**Phase C — Codebase rename.** *Entry:* Phase B assets finalized. *Exit:* all six §6 categories renamed in one atomic, scripted pass, including `docs/design-system.md` and `brnr-mobile/README.md`'s "Cinder" references; `yarn tsc --noEmit` clean across all workspaces; zero remaining case-insensitive `brnr` matches outside git history. **Sequencing unchanged from v2:** run after `01-product-strategy.md` Phase 0 and coordinate with T&S Phase 1 on shared files (`SettingsDrawer.tsx`, `chat.gateway.ts`).

**Phase D — Docs and store-listing rewrite.** *Entry:* Phase C done. *Exit:* `docs/appstore-listing.md` rewritten once, combining this document's naming pass with T&S's required changes; `README.md`/`CONTRIBUTING.md`/`SECURITY.md`/`MAINTENANCE.md`/`CHANGELOG.md` updated; new tagline/subtitle/positioning statement applied everywhere.

**Phase E — Public-facing cutover.** *Entry:* Phases A–D done; gated on infra/domain/app-store-enrollment work outside this document's scope. *Exit:* live domain and any store reservation point to Cairn; document marked done and archived.

---

## 8. Open Questions / Risks

- **No live trademark or domain-registrar check has been performed** — web/app-store-search-level diligence only, as scoped in every round to date. Run a real USPTO/EUIPO search and a live domain/handle check on Cairn before treating Phase A as final; a four-letter real word won't have a bare clean `.com` — budget for a `get-`/`use-`/`.chat`-pattern handle, unchanged advice from both prior rounds.
- **`00-OVERVIEW.md` is stale on this topic and this document has no authority to edit it.** It still states (§1 table, §2 point 5) that BRNR is "renamed to Cinder (runner-up: Cairn)" — the opposite of the settled outcome. Owned directly by the founder's office; flagged here, not edited.
- **Two small, low-severity Cairn hits from §2.1's deeper pass** — an early-stage, unbranded-hosting security product ("Cairn — Security you can rest on") and an open-source GitHub coding-agent repo (`cairn-dev/cairn`) — neither "moderately known," but both close enough to BRNR's audience (security-product register; HN-adjacent dev-tool register) that a founder should expect "isn't that already a thing?" at launch. Not name-blocking.
- **`docs/design-system.md` and `brnr-mobile/README.md` currently name the live, shipped design system "Cinder"** — a separate, real, in-production usage from the rejected brand-name candidate, needing explicit handling in Phase C (§6, §7).
- **Pre-launch timing is still the best-case scenario for a rename**, unchanged from both prior rounds: no app-store presence, install base, rating history, or SEO equity at risk.
- **A third rename inside one relaunch cycle has real institutional cost even pre-launch.** This round exists because the first two each failed a check the process hadn't yet learned to run; the process has now been run against three distinct failure modes (cross-category phonetic collision, live same-concept collision, this round's broader software/security sweep), and Cairn is the first candidate to clear all three — the strongest evidence this is the last round, resting on the same disclaimer as v1 and v2: no live registrar check yet.

---

*Document version: v3 — supersedes v2 (Fade) and v1 (Cinder). Name is settled as Cairn per founder direction; this document delivers the full metaphor-consistent system buildout (research, rationale, visual identity, voice, touchpoint inventory, phased plan) rather than re-litigating the naming decision.*

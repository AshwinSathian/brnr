# Brand site: Ash & Ember as material

Status: shipped · Tier: full · Baseline: acac9ca · Updated: 2026-12-05
Now: done. Next: owner review and deploy.

## Outcome
brnr.ashwinsathian.com opens and closes at the app's volume: charcoal bands, display type sized to its column, and a hero drawing that shows a message burning. The proof (what the server sees, the key after `#`) is the page's second anchor, and the page ends with a way to start a chat. Facts, privacy posture, accessibility and budgets stay where SPEC.md puts them. REVIEW.md has the findings this answers.
Done when:
- the slice checks C5–C8 pass (`npx playwright test --grep @s1` … `@s4` in brnr-site)
- `npm -w brnr-site run check` exits 0: gates, banned claims, axe at 390 and 1440 in both schemes (C1)
- `npm -w brnr-site run lighthouse` exits 0: performance ≥ 98, others 100, CLS 0 on every page (C2)
- `npm -w brnr-site run test:e2e` exits 0 (C3), and `npm run check:all` exits 0 (C4)
- `node ~/.claude/skills/loupe/bin/loupe.mjs` on the four pages reports 0 fail, and a jig-reviewer diff pass on the branch has no open Important (S5)

## Decisions
- Every page opens on a charcoal band (header, h1, lede), in both schemes; the home page also closes on one. The band sets `color-scheme: dark`, so `light-dark()` tokens resolve to their dark values inside it and the token block stays the one source. Reason: REVIEW.md 1, 3, 12; the app's Start is charcoal. Rejected: forcing the whole site dark (ignores the reader's light setting for long reading), and hand-picked hex values (a second palette to drift).
- Ember stays on two things a view: the wordmark and the hero's Start a chat. The closing Start a chat is ink (design-system.md's rule for a third). The hero drawing sits inside the hero band, and its one sent bubble uses `--bubble-mine`, the app's sent-bubble material, which design-system.md's allowlist permits and keeps outside the two-count. SPEC's "Nothing else is ember" gets that one exception. Reason: a drawing of the burn with no sent bubble would not be the app.
- The ember test gets stricter, never looser: its probe resolves `--accent` in both schemes (inside a dark band in light mode the old probe sees no ember at all), it also reads `background-image`, and the bubble exception is counted, not exempted by selector: exactly one element painting `--bubble-mine` on `/`, none on other pages. Reason: the owner's no-weakening rule; plan review finding 1.
- Start a chat's hover and focus add an underline to the label, the same for both. Reason: design-system.md has no focus rings, and `--accent` to `--accent-hover` moves only 0.05 L in dark (REVIEW.md 10).
- SPEC.md's design section changes in three places, each in the slice that needs it: "Nothing else is ember" (S2, the bubble), "Motion: the fuse only" becomes the fuse plus the hero's one burn sequence (S2), and "one large display line" becomes two, the hero's and the closing line's (S3). Reason: plan review finding 4; every rule that moves is listed here.
- The hero drawing becomes a short sample chat in which a view-once message is opened and burns to the app's ash line ("Opened · burned"), once, with CSS keyframes only; reduced motion shows the end state. It is labelled as a sample. Reason: REVIEW.md 4; the profile's signature moment is a message burning, and the waiting card shows the one state where nothing does. The fuse stays ink and keeps its one slow burn. The burn is a gradient mask with no noise image and no ember band, so it adds no asset and no ember.
- Display sizes are `clamp(rem, calc(rem + cqi), rem)`, so a headline fills its column at every width and still follows the reader's font size. Reason: viewport units over- or under-shoot when a column is half the page.
- No new script, font, image or dependency; no budget change in SPEC. Reason: none of this needs one. Mono for the link drawing would be a third font file over the two-file gate, so it is set in the display face.
- Not adopted, though peers use them: a giant footer wordmark, reveal-on-scroll, a stats row, a scroll-linked fuse. Reason: each is in loupe's slop catalogue (logo repetition, the same entrance on every section, hero metric row), and BRNR has no numbers to show.
- Copy changes are few and sourced: the 404 line, the hero drawing's sample messages and caption, the link drawing's two labels, the closing line, and the security contents. Every fact stays in SPEC's fact table or SECURITY.md. Reason: REVIEW.md finds the copy specific and in voice already.

## Out of scope
- The chat app (brnr-web). Nothing here needs it changed.
- Deploying. The branch is built and checked locally only; the owner deploys.
- The OG image and favicon: REVIEW.md keeps both as they are.

## Questions
- None.

## Assumptions
- The owner's message ("plan, make all changes … without limits") approves this plan; no one-way door is involved (no production, data or dependency change).
- A charcoal top band in light mode is acceptable on a display surface: loupe lets brand win there while contrast passes, and axe checks it at both schemes.

## Slices

### S1: Charcoal bands and display scale [done]
Goal: every page's header and title sit on a charcoal band in both schemes; the home h1 is sized to its column (at least 90 px at 1440, 48 px at 390); theme-color is charcoal in both schemes; Start a chat shows a visible focus and hover change; the ember probe sees both schemes.
Touch: `brnr-site/src/site.css`, `brnr-site/build.mjs`, `brnr-site/src/pages/index.html`, `brnr-site/src/pages/security.html`, `brnr-site/src/pages/privacy.html`, `brnr-site/src/pages/404.html`, `brnr-site/tests/site.spec.mjs`, `docs/plans/brand-site/SPEC.md`, `docs/plans/brand-site-design/`
Checks: C5
- Risk: text in the band misses AA in light mode because a token doesn't follow `color-scheme`. Detect: axe at both schemes, which C5 runs (each slice check runs its own tests plus the `@design` and `@a11y` ones). Fallback: set the token inside the band from its dark value in `site.css`.

### S2: The hero drawing burns [done]
Goal: the hero shows a sample chat (header with status, timer and ink fuse; three messages; a composer) where the view-once message burns once to "Opened · burned"; reduced motion shows that end state at load with no running animation; every animation in the drawing runs once; the fuse test stays as it is; no layout shift.
Touch: `brnr-site/src/site.css`, `brnr-site/src/pages/index.html`, `brnr-site/tests/site.spec.mjs`, `docs/plans/brand-site/SPEC.md`, `docs/plans/brand-site-design/`
Checks: C6, C9
- Risk: the burn animation costs CLS or Lighthouse performance. Detect: C9, Lighthouse on every page (CLS 0, performance ≥ 98). Fallback: opacity and transform only, with every element's box reserved from the first frame.

### S3: Home sections with their own forms [done]
Goal: How it works is a numbered timeline joined by the fuse line; What the server sees is a full-bleed band with the link drawn and split at `#`, then the table; the two honest sections are a pair; the page closes on a charcoal band with a display line and an ink Start a chat; step text is primary, not muted.
Touch: `brnr-site/src/site.css`, `brnr-site/src/pages/index.html`, `brnr-site/tests/site.spec.mjs`, `docs/plans/brand-site-design/`
Checks: C7
- Risk: the closing CTA turns ember and breaks the two-per-view rule. Detect: the strengthened ember test, which C7 runs. Fallback: ink, as decided.

### S4: Trust pages and the 404 [done]
Goal: /security has a contents list linking its six sections; both doc pages carry the band from S1 with their spec sheets set as sheets; the 404 says one dry line and links home.
Touch: `brnr-site/src/site.css`, `brnr-site/src/pages/security.html`, `brnr-site/src/pages/privacy.html`, `brnr-site/src/pages/404.html`, `brnr-site/tests/site.spec.mjs`, `docs/plans/brand-site-design/`
Checks: C8

### S5: Whole-site gates, second loupe pass, review [done]
Goal: C1–C4 pass; loupe runs again on the four pages at 390 and 1440 in both schemes and its findings are fixed or declined with a reason; after screenshots are saved; a fresh jig-reviewer diff pass on the branch has its Important findings fixed.
Touch: `brnr-site/src/site.css`, `brnr-site/src/pages/index.html`, `brnr-site/src/pages/security.html`, `brnr-site/src/pages/privacy.html`, `brnr-site/src/pages/404.html`, `brnr-site/build.mjs`, `brnr-site/tests/site.spec.mjs`, `brnr-site/README.md`, `docs/plans/brand-site/SPEC.md`, `docs/plans/brand-site-design/`
Checks: C1, C2, C3, C4

## Log
- 2026-12-05: Plan started at acac9ca, from the loupe review in REVIEW.md and landscape research (chattermeter.com, signal.org, simplex.chat, mullvad.net, proton.me/pass, ente.com).
- 2026-12-05: Plan review (jig-reviewer, plan mode): fix first, 5 Important, 2 Nit, all applied. The ember test counts the bubble instead of exempting it and reads background-image; slice checks run the design-rules and axe tests; Start a chat's focus is an underline, not a ring; every SPEC rule that moves is a Decision; the fuse test is kept and the burn gets its own; the burn has no noise image; display sizes follow the root font size.
- 2026-12-05: Approved by the owner through the request ("plan, make all changes … without limits"). No one-way door; approved without a further gate.
- 2026-12-05 03:26: jig verify S1: C5 pass
- 2026-12-05: S1 done. The header, each page's title block and the footer are `.band` (charcoal, `color-scheme: dark`) in both schemes; the home h1 is `clamp(2.75rem, 0.5rem + 12cqi, 8rem)` (96 px at 1440, 48 at 390) and --page grew from 72rem to 80rem so the h1 column clears 90 px; theme-color is one charcoal meta; Start a chat underlines on hover and focus; the resting demo card lost its shadow (REVIEW.md 7). The ember test now resolves both schemes and background images, and counts sent bubbles (at most one, home only). SPEC.md's design list records the band.
- 2026-12-05 03:29: jig verify S2: C6 pass; C9 pass
- 2026-12-05: S2 done. The hero drawing is a sample chat: two messages from them, then your gate code sent view once, which cools through the four `--bubble-mine` steps and chars away bottom up (`@property --burn` in a gradient mask, no image), leaving the app's ash line "Opened · burned" in the same grid cell, so nothing moves. Resting and reduced-motion state is the end state. SPEC.md's hero, ember and motion lines are amended.
- 2026-12-05 03:34: jig verify S3: C7 pass
- 2026-12-05: S3 done. Home sections are full-bleed with display-size h2s: How it works is four numbered steps on one fuse line (a row at 60rem, a column below, the ink tip at It burns); What the server sees is a panel band that draws the link split at `#` above the table; the two honest sections are a pair; Questions sit beside their heading; the page closes on the band with "Say it, then let it burn." and an ink Start a chat. Step text moved from muted to primary (REVIEW.md 6). The empty "Can't see" cell (REVIEW.md 8) stays: no sourced fact fills it.
- 2026-12-05 03:36: jig verify S4: C8 pass
- 2026-12-05: S4 done. /security's band carries a numbered contents list ("On this page", 44 px rows) beside the title on wide screens; its suite facts are a panel sheet with ruled rows; the 404 reads "Nothing here." then "Not even ash." at display size, its band meeting the footer. Privacy keeps no contents list: seven short sections.
- 2026-12-05 03:51: jig verify S5: C1 pass; C2 pass; C3 pass; C4 pass
- 2026-12-05: Branch review (jig-reviewer, diff mode, acac9ca..HEAD): ready, 0 Important, 5 Nits, all fixed: the burn test now requires the bubble at the start; display widths moved from `ch` to `em` (the fallback face doesn't match the "0" glyph, so `ch` could re-wrap on swap); /security's contents numbers moved off the links so they aren't read in the link names; SPEC's motion line names the whole hero sequence; the link-drawing Decision line now says it is set in the display face. Per-slice jig reviews were folded into this one branch review, as the owner's request asked.
- 2026-12-05: Second loupe pass: 0 fail on the three pages at 390 and 1440; the 1.4.4 root-size warnings on display lines are declined as in S1 (REVIEW.md, Second pass). S5 done and the plan shipped on the branch: not merged, not deployed.

# Brand site design review (loupe, red team)

Reviewed 2026-12-05 against `feat/brand-site-design` at acac9ca (the build that is live at
brnr.ashwinsathian.com), served locally by `wrangler dev`. Pages: `/`, `/security`, `/privacy`
and the 404, at 390 and 1440 px, light and dark. Profile: `.loupe.md` (Ash & Ember, release
stage). Screenshots: `/private/tmp/claude-501/s/521174056371/scratchpad/design/before/`
(`<page>-<width>-<scheme>[-fold].png`); the live app's Start screen for comparison is
`design/app-start-1440-{dark,light}.png` beside it.

## Summary

The site is correct, accessible and quiet. It is quieter than the product it sells, and that
is the main problem. The app's Start screen sets BRNR in ember at 9rem (144 px) on charcoal. The
site's largest type is a 76 px ink headline on paper, and its wordmark is 28 px. A visitor who
taps Start a chat gets louder as they leave the site. The page is built from one section
template repeated five times. Its one picture needs a caption to explain itself. There is no way
to start a chat after the proof without scrolling back about 2,300 px.

Measured checks are clean. The loupe measure, interact and stress runners found 0 fails on
`/`, `/security` and `/privacy` at 390 and 1440. There were two warnings, both on `/`. The
hero's Start a chat shows little visible change on focus. The 76 px h1 does not grow at 200%
root size; S1 declined that one with a reason (PLAN.md Log, 2026-12-04). The findings below are
taste, identity and conversion. None is a Blocker.

Distinctiveness verdict: **default-assembled**, with two owned things. The fuse and the frank
"what it doesn't protect against" copy belong to BRNR. The rest is the 2024–26 editorial SaaS
template: a left-aligned headline with a device card on the right, then hairline-ruled sections
with the heading in a 15rem margin column, repeated. Swapping these one by one would only produce
the next default, so the fix is a direction (rework R1), not a list of swaps.

## Findings

| # | Impact | Basis | Page, element | Finding (evidence) | Fix |
|---|---|---|---|---|---|
| 1 | Major | Taste | `/` hero `h1`, `.wordmark` | The site is quieter than the app. h1 is 76 px at 1440 and 41 px at 390, and the wordmark is 28 px. The app's Start wordmark is `--text-display`, up to 144 px, ember on charcoal (app-start-1440-dark.png). At 1440 the h1-to-body ratio is 3.8:1. Chattermeter's hero runs about 9:1 and Signal's about 3.6:1. | Size the display line to its column (container units), roughly 2× today, so the page opens at the app's volume. |
| 2 | Major | Taste | `/`, all of `.section` | One template, five times. Each section has a 1px top rule, a 28 px h2 in a 15rem margin column, and body text at 36rem. "What the server sees" is the proof, and it has the same weight as "Questions". The scroll has no rhythm, and nothing tells a reader which section matters (before/home-1440-light.png). | Give each section the form its content needs: a timeline for the steps, a full-bleed band for the proof, a paired spread for the two honest sections. Use display-size h2s. |
| 3 | Major | Taste | `/`, page ground | Colour commitment is zero. In light mode every pixel of ground is paper (`--bg`), and ember paints only two small things. Ash & Ember is the brand's material ("things burn down to ash", `.loupe.md`), and the site never shows charcoal unless the OS is dark. Chattermeter commits through full-bleed grounds, dark at both ends with a light middle, and keeps its accent inside product UI (chattermeter.com, 2026-12-05). | Open and close every page on a charcoal band in both schemes (`color-scheme: dark` on the band, so the tokens stay the one source). Keep ember on its two things. |
| 4 | Major | Taste | `/` hero `.demo`, `figcaption` | The one picture needs a caption to work: "The line under the header is the chat's fuse. It burns down to the moment the chat ends." The fuse is a 2 px line that moves from 4% to 28% over 90 s (`site.css` `@keyframes burn`), so nobody sees it move. The drawing shows the waiting card, the one state where nothing burns. The profile's signature moment is "a sent bubble cools from ember to ash", and the site never shows anything burning. | Draw the moment the product exists for: a short sample chat where a view-once message is opened and burns to the ash line, once, as the app does it. Reduced motion shows the end state. Label it as a sample. |
| 5 | Major | Taste | `/`, conversion path | There is one Start a chat in the page body, and it sits at y = 577 of a 3,105 px page (1440). Below the proof, the limits and the FAQ (which ends at y = 2,908), the only way forward is the header pill, 2,300 px up. The header doesn't stick. | Close the page with a second Start a chat in a closing band. It is ink, not ember (design-system.md: where ember would spend a third, the second thing goes ink). |
| 6 | Minor | Web | `/` `.steps li p` | Muted paragraphs. Each step's two-line description is `--text-muted`, but design-system.md says muted is "for one-line meta only". | Steps text in `--text-primary`. |
| 7 | Minor | Web | `/` `.demo-screen` | `box-shadow: var(--shadow-lg)` on a resting card. design-system.md: shadows "only on things that float: menus, dialogs, toasts". | Drop the shadow. The band's ground separates the drawing. |
| 8 | Minor | Taste | `/` "What the server sees" table | The two columns hold 4 and 3 items, so the last "Can't see" cell is empty. At 390 each column is 173 px, and the strongest single fact on the site, the key after the `#`, is one cell among seven. | Make the key the headline visual: the link drawn with the part after `#` marked as never sent. Keep the table for the rest. |
| 9 | Minor | Taste | `/` "How it works" | The heading "How it works" would fit any product. Step numbers are muted 20 px digits, so the order is weak. | Keep the plain heading (it gets quoted). Set the steps as a numbered timeline joined by the fuse line, the motif the app already uses for a chat's life. |
| 10 | Minor | Web | `/` hero `.cta` focus | loupe interact warning: focus moves the background from `--accent` to `--accent-hover`, about 0.05 L, which is hard to see. | Raise the focus/hover change: a 2px ring in the band's text colour offset from the pill, the same on hover (focus = hover rule). |
| 11 | Minor | Taste | `/security` | Six sections and about 1,000 words, with no contents. A reader looking for "Where keys live" has to scroll. | A contents list under the page title, linking the six section ids. |
| 12 | Minor | Taste | `/security`, `/privacy` `.doc-head` | The trust pages open on paper with the same template as the home page's middle. They don't look like the same product as the app or the home hero. | The same charcoal band as the home page, holding the header, h1 and lede. |
| 13 | Polish | Taste | 404 | "Nothing here." "This page doesn't exist." The second line restates the first, and the page offers only a link home. | One dry line in the voice, then home. |
| 14 | Polish | Taste | `<meta name="theme-color">` | Light mode sets paper, so with a charcoal band (fix 3) the browser chrome on phones would not match the top of the page. | Both schemes set the band's charcoal. |

waived: 0

Kept as they are, after attack:
- **OG image** (1200×630, charcoal, ember wordmark, the h1, an ink fuse). It already matches the
  direction below. Redrawing it would change nothing a person sees in a share card.
- **Favicon** (ember B on charcoal). It is the app's mark, and it identifies.
- **Copy.** The h1, the limits list and the FAQ are specific, sourced and in voice. Fix 13 and
  the new lines this review adds are the only copy changes.

## Trust

No deceptive design. Every factual sentence maps to SPEC.md's fact table or SECURITY.md (gated
by `site-gates.test.mjs`). The site has no figures, logos, testimonials or ratings, and it
should stay that way: the landscape's loud proof (Proton's 100M users and 4.8 rating, SimpleX's
download counts) is exactly what BRNR can't and shouldn't show.

## Landscape (fetched 2026-12-05)

- **chattermeter.com.** The owner's reference. It is loud through scale: the h1 is
  `clamp(2.75rem, 9vw, 9.375rem)` and the closing line goes to about 190 px, against 17 px body.
  It commits through full-bleed grounds (navy, paper, tint, paper, navy) and keeps its accent
  inside product UI. Motion is data arriving, once, and off under reduced motion. Its one hero
  CTA sits beside an interactive demo with labelled sample data ("Asleep, politely"). Headlines
  are two or three words with a full stop. Taken here as mechanisms only: the scale ratio, ground
  commitment, product-as-picture with dry sample content, and motion that shows a state change.
  Not taken: its look, layout, colours, giant footer wordmark (a catalogued tell: logo
  repetition), or reveal-on-scroll.
- **signal.org.** Quiet, with fixed px type up to 58 px. The trust line is structural ("No ads.
  No trackers. No kidding."). One CTA.
- **simplex.chat.** Medium-loud. Proof sits under the hero (downloads, dated Trail of Bits
  audits), and it has a "not even servers" sentence. Too many CTAs.
- **mullvad.net/en.** A manifesto voice at both ends, with operational proof (price, address,
  key) in the footer.
- **proton.me/pass.** The loud commercial end: user counts, ratings, press logos, about ten CTAs.
  The counterexample.
- **ente.com.** One recurring character carried through every section.

Where BRNR stands: it is the only one with no install and no account. It can't borrow audit
strips or numbers. What it can own is showing the burn and showing the key that never leaves
the browser. No peer draws its own data path.

## Reworks

**R1. Commit to Ash & Ember as material (bar: Identity, condition 4; also clusters 1, 2, 3, 4,
12).**
- What changes: every page opens on a charcoal band holding the header and the page's display
  line, and the home page closes on one. Display type is sized to its column, up to about
  twice today. The middle stays paper in light mode and moves to a panel ground in dark mode for
  the proof band. Ember stays on its two things: the wordmark and the hero's Start a chat. The
  hero picture becomes the burn.
- Evidence: findings 1–4 and 12. The app's Start screen is already charcoal with a 144 px ember
  wordmark, so this is the product's own identity, not a borrowed look.
- Cost: `site.css` mostly rewritten, all four page fragments restructured into full-bleed
  sections, `build.mjs` header and theme-color. No new files, fonts or scripts.
- Unlocks: the site and the app read as one product, and the first screen states the brand.
- Smallest experiment: the hero band alone (slice S1) compared before and after at 390 and 1440,
  in both schemes.

No other rework warranted. The information architecture (three pages, one action) and the
content order are right for the job (SPEC.md, "The job of the site").

## Enhancements

- **The link, drawn** (Purpose). Show the invite link split at `#`, with the left part labelled
  "sent to the server" and the right "stays in your browser". It is BRNR's most checkable claim,
  and no peer draws it.
- **The fuse as the page's recurring line** (Craft). It appears in the hero drawing's header, as
  the line joining the four steps, and as the rule under the closing line. It is static except in
  the hero, as in the app, where it never animates while idle.

## Coverage

| Area | How |
|---|---|
| Contrast, targets, type, motion | Measured (loupe measure, 390 and 1440 × light, dark) |
| Keyboard, names, focus | Measured (loupe interact) |
| Reflow, text spacing, 200% text | Measured (loupe stress) |
| Screen reader | Not checked (no VoiceOver run) |
| Real phones | Not checked |
| Forced colours, increased contrast | By eye from CSS |

## Unverified

- Safari and Firefox rendering of the redesign beyond C3's `@engines` tests. Verify on a device.
- VoiceOver reading of the hero drawing. It is one `role="img"` with a label, so it should read
  as one sentence.

## Second pass (after S1–S4)

loupe's runners on `/`, `/security` and `/privacy` at 390 and 1440: 0 fail. The Start a chat focus
warning (finding 10) is gone. One warning remains on each page, 1.4.4: display lines sized in
container units grow less than 200% when only the root font size doubles. Declined, as in S1:
browser zoom scales them fully, and doubling a 96 px line would push the page's only action off a
laptop screen. Screenshots after: `design/after/` (reduced motion, so the hero shows its end
state; `demo-<width>-<ms>.png` are frames of the burn with motion).

Red-team pass on the result, by eye at 390 and 1440 in both schemes:
- In dark mode the band and the page share one ground, so the band shows only through the
  display type, the proof band's panel and the rules between sections. Kept: lightening the page
  in dark mode would break the app's own ground.
- The reserved row above the ash line (the "View once" flag keeps its space) leaves a slightly
  larger gap before "Opened · burned" than between messages. Kept: removing it would move the
  log when the flag goes, which is the layout shift the drawing avoids.
- The empty "Can't see" cell (finding 8) stays. No sourced fact fills it, and the key now has its
  own drawing above the table.

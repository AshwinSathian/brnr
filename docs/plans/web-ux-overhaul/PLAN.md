# BRNR web UX overhaul (Dec 2026)

Status: building · Tier: full · Baseline: f9072aa · Updated: 2026-12-04
Now: S9 doing.

## Outcome
BRNR web feels like a 2027 product: one idea (the chat's lifetime is a fuse, messages are ember that
turns to ash) carried through every screen; sending, receiving, burning, opening and closing all move
with one motion system; the chat header is one row with a live status sentence; joins, leaves and
verification are events in the log; desktop uses its width; light theme leaves the cream-and-rust
look. Every finding ranked Major in review-live.md and the top 12 in review-code.md is fixed or
logged with a reason. Live at brnr.ashwinsathian.com.
Done when:
- `npm run check:all` exits 0 (tells, verify, web typecheck/lint/test, gates:web)
- `npx -w brnr-web vitest run src/styles/contrast.test.ts src/components/chat/logModel.test.ts` passes (C1, C3)
- `E2E_LOCAL_STACK=1 npx -w brnr-web playwright test tests/e2e/15-overhaul.spec.ts --project=chromium` passes (C2, C4–C7, C11–C13)
- `node docs/reviews/ux-overhaul-2026-12/after/check.mjs` finds every shot in its manifest and after-review.md starts `Verdict: ready` (C10)
- `node scripts/smoke-prod.mjs` passes after deploy (C9)

## Decisions
- Art direction "Fuse": a thin lifetime line under the header shortens toward the chat's end (ember tip, ash behind); the same fuse is the TTL picker on Start; bubbles keep ember→ash by age; burning is a char-dissolve (animated noise mask), not a fade. Reason: the subject's own material, already half-present; competitors (Signal, Snapchat) show timers as icons, none as the screen's frame.
- Keep Bricolage Grotesque + Figtree + JetBrains Mono (codes only); fix the wordmark and titles with Bricolage's opsz (96) and wdth (75–85) axes; new type scale 12/14/16/20/28/44 + one display size. Reason: owner picked the faces last week; review faults their use (default opsz), not the faces. Alternative rejected: Mona Sans (another 60 kB, loses the brand's warmth).
- Colour tokens move to OKLCH at equal contrast; the light theme ground goes from cream to a neutral warm paper and the sent bubble from rust to the ember ramp at light lightness; "Verified" drops the off-palette green for ink + check. Reason: cream+rust reads as the generic assistant palette; contrast.test.ts gains an oklch() parser first so the gate never goes blind.
- Motion: tokens for press 90 / micro 120 / enter 220 / exit 140 / sheet 300 / burn 700 ms; `--ease-out`, `--ease-in`, `--ease-inout` and one critically damped `linear()` spring; no overshoot (design-system.md rule kept). Exits at ~0.6× enter. Only opacity, transform and mask animate. Reduced motion keeps opacity-only versions per token instead of the global `!important` kill. Reason: one vocabulary makes every move consistent; the global kill erases the designed fallbacks today.
- Platform, progressive: `@starting-style` + `transition-behavior: allow-discrete` for dialog/popover/message enter-exit; `document.startViewTransition` for route changes with the chat code morphing Start→waiting; `field-sizing: content` on the composer with the current JS resize kept only where unsupported. Browser floor (chrome123/safari17.5/firefox125) unchanged; anything above it degrades to an instant change. Reason: floor is an owner decision; all of these degrade safely.
- Log pinning: S2 spikes both a ResizeObserver pin and a column-reverse scroller around one wrapper (DOM order unchanged) and keeps the one that holds position on all four e2e projects with less code. Reason: column-reverse pins natively (Safari too) but shifts a reader scrolled up when a message arrives; ResizeObserver needs hand-written Safari compensation.
- Header: one row (back, code/name, live status sentence, actions) plus the fuse; the three chips and the joined row go; joins, leaves, verification, key changes and burn policy become timestamped system lines in the log. Reason: review-live rework A; fixes stale "They're here".
- Desktop ≥1100px: a side rail (chat facts: code, fuse, safety-number state, burn rule; actions: verify, report, leave, wipe) beside a centred log column; the rail is the header menu's content on a phone sheet. Reason: desktop is a stretched phone today; one component serves both.
- Read receipts become monotonic in the reducer (keep the later seen id by log position) and in the view. Reason: they go backwards today, and a replayed older id would undo a view-only fix.
- Invite for an `unavailable` code says one honest line ("This chat already has two people, or it has ended") before any Join button; no wiped/full split. Reason: the API's availability status can't tell them apart and API changes are out of scope.
- QR stays behind its button at every width. Reason: earlier owner-reviewed decision (CodeCard.tsx): a visible QR can be read from across a room or a screen share.
- Links in messages become tappable (`rel="noopener noreferrer"`, `target=_blank`), no previews. Reason: previews leak to third parties; plain links are expected.
- Deploy once, after S9 (build = deploy). Reason: slices are verified on the e2e stack; one release keeps the live app coherent. Rollback: `scripts/rollback.sh`.

## Out of scope
- Logged, not fixed: invite copy that knows a 1 h/4 h timer before joining (live #22 half; needs the TTL in the availability API).
- brnr-mobile, API or protocol changes, new message types (images, voice), multi-chat inbox.
- Owner rules stay: no focus rings, they/them copy, accent allowlist (re-counted), no overshoot.

## Questions
- None.

## Assumptions
- Owner's "full autonomy, ship it" covers the production deploy; nothing here is one-way (code-only, rollback exists).
- 1100px is the rail breakpoint; container queries on the chat shell decide it.
- Linkify without a confirm step; the referrer is stripped.

## Slices

### S1: Foundation v3: tokens, type, motion, press and hover [done]
Goal: OKLCH tokens at equal contrast, neutral light ground, new type and space scale, Bricolage axes, motion tokens with per-token reduced motion (global `!important` kill removed), `:active` press on every control, hover only under `(hover: hover)`, IconButton primitive, dead/duplicate CSS gone, burn duration read from one source, design-system.md rewritten for v3.
Touch: `brnr-web/src/index.css`, `brnr-web/src/ui.css`, `brnr-web/src/styles/contrast.test.ts`, `brnr-web/src/components/ui/Button.tsx`, `brnr-web/src/components/ui/IconButton.tsx (new)`, `brnr-web/src/components/chat/ChatHeader.tsx`, `brnr-web/src/components/chat/Composer.tsx`, `brnr-web/src/components/chat/MessageBubble.tsx`, `brnr-web/src/components/chat/MessageList.tsx`, `brnr-web/src/pages/StartPage.tsx`, `brnr-web/src/components/settings/SettingsDrawer.tsx`, `brnr-web/index.html`, `docs/design-system.md`, `scripts/web-tells.sh`, `brnr-web/tests/e2e/15-overhaul.spec.ts` (new)
Checks: C1, C11
- Risk: OKLCH conversion shifts a pair under 4.5:1. Detect: C1 parses oklch and fails. Fallback: nudge L for that token only.
- Risk: `:hover` creeps back unguarded. Detect: web-tells.sh check for `:hover` outside `@media (hover: hover)`. Fallback: none needed; the check blocks.

### S2: Log scroll and pinning [done]
Goal: the log stays pinned to the newest line when typing, composer growth or the keyboard shrink it; first paint lands at the bottom without smooth-scrolling; own sends scroll down; a reader scrolled up keeps position and sees the jump pill, which rides the composer; `--vvh` fixed for standalone PWA (safe-area) and iOS `offsetTop`.
Touch: `brnr-web/src/pages/ChatPage.tsx`, `brnr-web/src/ui.css`, `brnr-web/tests/e2e/15-overhaul.spec.ts` (new)
Checks: C2
- Risk: pinning fights the reader. Detect: C2 scrolls up, receives, asserts position held and pill shown. Fallback: pin only within 48px of bottom.

### S3: Bubble content and state [done]
Goal: runs group with one tail and one timestamp; desktop hover action takes no row; emoji-only renders large; queued sends look pending; links tappable; typing sits in the log after the last message; receipts monotonic in reducer and view; view-once sender sees "Opened" without the text, receiver keeps an ash "View once · Burned" tombstone (no reflow); armed composer styled from `data-armed`; Enter sends on fine pointers, Return is a newline on touch.
Touch: `brnr-web/src/components/chat/MessageList.tsx`, `brnr-web/src/components/chat/MessageBubble.tsx`, `brnr-web/src/components/chat/TypingIndicator.tsx`, `brnr-web/src/components/chat/Composer.tsx`, `brnr-web/src/components/chat/logModel.ts` (new), `brnr-web/src/components/chat/logModel.test.ts` (new), `brnr-web/src/components/chat/Linkified.tsx` (new), `brnr-web/src/chat/state.ts`, `brnr-web/src/chat/state.test.ts`, `brnr-web/src/chat/session.ts`, `brnr-web/src/chat/session.test.ts`, `brnr-web/src/pages/ChatPage.tsx`, `brnr-web/src/ui.css`, `brnr-web/tests/e2e/09-lifecycle.spec.ts`, `brnr-web/tests/e2e/15-overhaul.spec.ts` (new)
Checks: C3, C12
- Risk: tombstone keeps plaintext in DOM. Detect: C12 asserts the burned item has no message text. Fallback: ghost-only, as today.

### S4: Enter motion and the burn [done]
Goal: bubbles enter with the spring from their side (history and reduced motion don't travel); burn is the char-dissolve (noise mask) with ember edge, opacity-only under reduced motion; Safari keeps position when bubbles above burn.
Touch: `brnr-web/src/components/chat/MessageList.tsx`, `brnr-web/src/components/chat/MessageBubble.tsx`, `brnr-web/src/pages/ChatPage.tsx`, `brnr-web/src/ui.css`, `brnr-web/src/index.css`, `brnr-web/src/assets/char.svg` (new), `brnr-web/tests/e2e/15-overhaul.spec.ts` (new), `brnr-web/tests/e2e/helpers.ts`, `brnr-web/tests/e2e/09-lifecycle.spec.ts`
Checks: C13
- Risk: mask animation janks on low-end Android. Detect: 11-render-profile + Lighthouse in gates:web. Fallback: plain fade under `(update: slow)`.

### S5: Header, status sentence, fuse, log events, leaving [done]
Goal: one-row header (≤64px at 390) with the fuse; one live status sentence (Waiting / Here / Away / Left / Reconnecting, debounced 1 s); join, leave, verify, key change as log lines; when they leave, the composer is disabled with the reason and offers Wipe now / Start a new chat; the leaver lands on the ended screen ("You left the chat"); burn glyph becomes a depleting ring; verified state in ink.
Touch: `brnr-web/src/components/chat/ChatHeader.tsx`, `brnr-web/src/components/chat/Fuse.tsx` (new), `brnr-web/src/components/chat/JoinedRow.tsx`, `brnr-web/src/components/chat/MessageList.tsx`, `brnr-web/src/components/chat/MessageBubble.tsx`, `brnr-web/src/components/chat/Composer.tsx`, `brnr-web/src/components/chat/logModel.ts` (new), `brnr-web/src/pages/ChatPage.tsx`, `brnr-web/src/pages/ChatRefusal.tsx`, `brnr-web/src/lib/refusal.ts`, `brnr-web/src/chat/state.ts`, `brnr-web/src/chat/state.test.ts`, `brnr-web/src/chat/session.ts`, `brnr-web/src/components/ui/Menu.tsx`, `brnr-web/src/ui.css`, `brnr-web/tests/e2e/15-overhaul.spec.ts` (new), `brnr-web/tests/e2e/09-lifecycle.spec.ts`, `brnr-web/tests/e2e/14-z-ui.spec.ts`, `brnr-web/tests/e2e/05-chat-page.spec.ts`, `brnr-web/tests/e2e/07-accessibility.spec.ts`, `brnr-web/tests/e2e/11-render-profile.spec.ts`, `brnr-web/tests/e2e/12-chaos.spec.ts`, `brnr-web/tests/e2e/13-z-logic.spec.ts`
Checks: C4
- Risk: losing a fact the chips showed. Detect: C4 asserts Encrypted and verification state are reachable from the header. Fallback: keep one compact lock+state token.

### S6: Desktop rail and phone sheet [done]
Goal: at ≥1100px a side rail holds chat facts and actions; on phone the same content opens as a sheet from the header; the kebab menu keeps only what the rail doesn't hold.
Touch: `brnr-web/src/components/chat/ChatRail.tsx` (new), `brnr-web/src/components/chat/ChatHeader.tsx`, `brnr-web/src/pages/ChatPage.tsx`, `brnr-web/src/ui.css`, `brnr-web/tests/e2e/15-overhaul.spec.ts` (new), `brnr-web/tests/e2e/helpers.ts`, `brnr-web/tests/e2e/05-chat-page.spec.ts`, `brnr-web/tests/e2e/07-accessibility.spec.ts`, `brnr-web/tests/e2e/09-lifecycle.spec.ts`, `brnr-web/tests/e2e/10-ui-foundation.spec.ts`, `brnr-web/tests/e2e/13-z-logic.spec.ts`, `brnr-web/tests/e2e/14-z-ui.spec.ts`
Checks: C5
- Risk: duplicate actions. Detect: C5 asserts each action appears once per viewport. Fallback: hide menu items the rail shows.

### S7: Start, waiting, invite, join, ended, privacy [done]
Goal: Start recomposed around the wordmark and one action, TTL as an inline fuse segmented control (no Change/Done); waiting screen states the code once, no internal scroll; /c shows the honest unavailable line instead of an invite; ended/refusal pages get a designed close with the wordmark and a next step; privacy has a back link.
Touch: `brnr-web/src/pages/StartPage.tsx`, `brnr-web/src/pages/JoinPage.tsx`, `brnr-web/src/pages/ChatRefusal.tsx`, `brnr-web/src/pages/PrivacyPage.tsx`, `brnr-web/src/components/chat/CodeCard.tsx`, `brnr-web/src/components/chat/EmptyState.tsx`, `brnr-web/src/lib/ttlCopy.ts`, `brnr-web/src/ui.css`, `brnr-web/tests/e2e/15-overhaul.spec.ts` (new), `brnr-web/tests/e2e/02-start-page.spec.ts`, `brnr-web/src/components/ui/RadioGroup.tsx`, `brnr-web/playwright.config.ts`, `brnr-web/tests/e2e/04-routing.spec.ts`, `brnr-web/tests/e2e/05-chat-page.spec.ts`, `brnr-web/tests/e2e/07-accessibility.spec.ts`, `brnr-web/tests/e2e/09-lifecycle.spec.ts`, `brnr-web/tests/e2e/10-ui-foundation.spec.ts`, `brnr-web/tests/e2e/14-z-ui.spec.ts`
Checks: C6
- Risk: /c pre-check consumes the seat. Detect: C6 opens /c#code twice, then joins once. Fallback: availability endpoint only (it claims nothing).

### S8: Overlays and transitions [done]
Goal: dialogs stay mounted through exit; menus/popovers exit; phone sheets rise from the edge and desktop drawer slides; toasts and update banner in the top layer; route changes use view transitions with the code morph; safety-number dialog's primary is "Compare", verify secondary; settings on phone is a sheet; quick-exit help matches input type.
Touch: `brnr-web/src/components/ui/Dialog.tsx`, `brnr-web/src/components/ui/Menu.tsx`, `brnr-web/src/components/ui/Toast.tsx`, `brnr-web/src/lib/openChat.ts`, `brnr-web/src/lib/viewTransition.ts` (new), `brnr-web/src/App.tsx`, `brnr-web/src/components/chat/SafetyNumberDialog.tsx`, `brnr-web/src/components/settings/SettingsDrawer.tsx`, `brnr-web/src/components/ReportModal.tsx`, `brnr-web/src/ui.css`, `brnr-web/tests/e2e/15-overhaul.spec.ts` (new), `brnr-web/tests/e2e/10-ui-foundation.spec.ts`, `brnr-web/src/pages/ChatPage.tsx`, `brnr-web/src/pages/JoinPage.tsx`, `brnr-web/src/components/chat/ChatHeader.tsx`, `brnr-web/tests/e2e/05-chat-page.spec.ts`, `brnr-web/tests/e2e/09-lifecycle.spec.ts`, `brnr-web/tests/e2e/helpers.ts`
Checks: C7
- Risk: focus return breaks with deferred unmount. Detect: C7 + 07-accessibility. Fallback: unmount at once under reduced motion or without transition support.

### S9: Review, visual verification, ship [doing]
Goal: fresh-context code review and loupe review of the result; fixes; screenshots of every journey per manifest; docs/voice/design-system current; release and smoke.
Touch: `docs/reviews/ux-overhaul-2026-12/after-review.md` (new), `docs/reviews/ux-overhaul-2026-12/after/check.mjs` (new), `docs/reviews/ux-overhaul-2026-12/after/manifest.json` (new), `docs/design-system.md`, `docs/voice.md`, `brnr-web/src/ui.css`, `brnr-web/tests/e2e/15-overhaul.spec.ts` (new)
Checks: C8, C9, C10
- Risk: deploy breaks live. Detect: C9 smoke. Fallback: `bash scripts/rollback.sh`.

## Log
- 2026-12-04: Plan started at f9072aa.
- 2026-12-04: Drafted from research-external.md, review-live.md, review-code.md (docs/reviews/ux-overhaul-2026-12/).
- 2026-12-04: jig-reviewer round 1 (9 findings) applied: leaving fix corrected to after-leave ended screen + composer; vvh, data-armed, receiver tombstone added; honest unavailable line (API can't split wiped/full); C10 manifest + verdict line; S1 gets C11; S2 split into S2a/b/c; burn duration single source; reducer-level monotonic receipts; pinning reason restated, spike in S2a. QR stays behind button (prior decision).
- 2026-12-04: Approved by agent; no gate applied (no one-way doors, no open questions; owner gave full autonomy incl. ship).
- 2026-12-04: Slices renumbered S1–S9 (S2a/b/c became S2–S4) for the plan format.
- 2026-12-04 02:22: jig verify S1: C1 pass; C11 pass
- 2026-12-04 02:28: jig verify S1: C1 FAIL (exit 1 (expected 0): ./App.tsx:25:  return `rgb(${r}, ${g}, ${b})`;); C11 pass
- 2026-12-04 02:29: jig verify S1: C1 pass; C11 pass
- 2026-12-04: S1 done. Tokens are OKLCH at equal contrast (contrast.test.ts parses oklch); light ground is neutral paper; motion tokens (press/micro/enter/exit/sheet/burn, critically damped linear() spring, travel distances that reduced motion zeroes) replace the global !important kill; every :hover sits under (hover: hover); one press rule scales every control; buttons and fields are pills; Bricolage loads its opsz file. Outside Touch: App.tsx + lib/rgbOf.ts (theme-color from oklch), main.tsx (explicit theme before first paint: fixed a flaky contrast test and a real theme flash), helpers.ts + 10-ui-foundation.spec.ts (colours read through a canvas), public/manifest.json. IconButton primitive skipped: the shared press rule removed the duplication it was for. design-system.md rewrite moves to S9, once the system stops moving.
- 2026-12-04 02:55: jig verify S2: C2 pass
- 2026-12-04 02:57: jig verify S2: C2 pass
- 2026-12-04: S2 done. useLogPin (ChatPage) re-pins on any ResizeObserver change to the log or its content while pinned; only the reader moving up (scrollTop falling, a wheel or a drag) unpins, because a queued scroll event can land after content grew. Kept ResizeObserver over column-reverse: it passed chromium and mobile-safari with one hook and no reading-order risk. Short chats sit by the composer (content margin-top auto); the pill rides the composer; the page is fixed to the visual viewport (height and iOS offsetTop) and pads the safe area itself. The pill now rises from an effect, not a render-phase update, which dropped it in Chromium.
- 2026-12-04 03:23: jig verify: C1 pass; C2 pass; C3 pass; C4 FAIL (exit 1 (expected 0): You may need to escape symbols like "$" or "*" and quote the arguments.); C5 FAIL (exit 1 (expected 0): You may need to escape symbols like "$" or "*" and quote the arguments.); C6 FAIL (exit 1 (expected 0): You may need to escape symbols like "$" or "*" and quote the arguments.); C7 FAIL (exit 1 (expected 0): You may need to escape symbols like "$" or "*" and quote the arguments.); C8 FAIL (exit 1 (expected 0): FAIL precache 833914 B > 819200 B); C9 pass; C10 FAIL (exit 1 (expected 0): Error: Cannot find module '/Users/ashwinsathian/Documents/Personal/brnr/docs/reviews/ux-overhaul-2026-12/after/check.mjs'); C11 pass; C12 pass; C13 FAIL (exit 1 (expected 0): You may need to escape symbols like "$" or "*" and quote the arguments.)
- 2026-12-04 03:27: jig verify S3: C3 pass; C12 pass
- 2026-12-04: The 03:23 run above was a mis-invoked `jig verify` (no --slice), so it ran every slice's checks; S4–S9 checks fail because those slices aren't built. It did surface one real finding: C8's precache budget is over (812 KiB at b5a2276, 814 KiB with S3; budget 800 KiB). Cause: S1 switched Bricolage to the opsz file (77 kB). Owner decision pending before S9; not an S3 regression.
- 2026-12-04: S3 done. logModel.ts holds the pure log rules (runs, a new day starts a run, seen-through index, emoji-only, http(s) link tokens). Receipts are monotonic in the reducer and in the view. A burned view once is a text-free ash line on both sides (new `burnt` action; the server's delete echo keeps it); the toast is gone and focus still moves off the burned item. Bubble corners come from CSS (tail on the sender's side), the pointer's actions button sits beside the bubble, the meta row shows once per run, queued sends are faint, the typing dots sit in the log with the words in a status region, the armed field is ember, and Return is a newline on coarse pointers. Touch grew session.test.ts (burn now leaves a tombstone) and 09-lifecycle.spec.ts (new burned copy; the burn is 700 ms since S1).
- 2026-12-04: Precache budget fixed (owner chose the subset over raising the budget). JetBrains Mono is now a 16 kB file pinned to wght 500 and cut to Basic Latin (brnr-web/src/assets/fonts/jetbrains-mono-code-500.woff2, made with fonttools in a scratch venv, no repo dependency); precache 790.8 KiB of 800. Codes and safety digits only ever used 500.
- 2026-12-04 04:00: jig verify S4: C13 pass
- 2026-12-04 04:12: jig verify S4: C13 pass
- 2026-12-04: S4 done. Live messages grow in from their sender's corner on the spring via @starting-style, gated by data-live on the log (set a frame after the first sync), so history and ghosts paint still; reduced motion leaves only the fade (new --enter-scale token). The burn chars: three composited mask layers (solid ∪ (char.svg noise ∩ rising line)) with an ember band sized in px; ghosts of the first message burn below the date and joined rows. The log owns scroll anchoring (overflow-anchor: none plus useLogPin's anchor) because Chrome's native anchoring drifted 6 px when a ghost left and Safari before 18 has none; a mutation run without it moved the reader 136 px. Unpinning now ignores a scrollTop fall no bigger than the content shrank (a reload's clamp read as the reader moving). Touch grew index.css, helpers.ts (settle: wait for finite animations) and 09-lifecycle (axe audits the resting page, not a message mid-fade).
- 2026-12-04 05:00: jig verify S5: C4 pass
- 2026-12-04: S5 done. The header is one row: code, one status sentence (away and reconnecting debounced 1 s so a blip doesn't flash), the trust state as one shield button (ink with a check once verified), and the fuse along its foot. Leaving and verifying are timestamped lines in the log; key-change lines are moot because a key change closes the chat (D9). When they leave, the composer becomes a bar with Wipe now and Start a new chat; the leaver lands on "You left the chat." The burn glyph is a ring that empties by quarter.
- 2026-12-04: S5 also fixed two things the slice exposed. The header and message menus closed themselves when a scroll event moved nothing (the log re-pinning); Menu now hides on scroll only when its trigger moved. And on WebKit an entering message's translate and scale added scrollable overflow that no ResizeObserver saw, so the pin chased it and lost; .chat-log-content now clips its block axis. Specs that sent with Enter now press Send, since S3 made Enter a newline on touch; those runs found it on mobile-safari.
- 2026-12-04 05:41: jig verify S6: C5 pass
- 2026-12-04: S6 done. From 1100px a rail beside the centred log column holds the code with Copy, the timer in words over a resting fuse, the burn rule with What burns, the safety state, and the actions (Quick exit, Settings, Report, Leave, Wipe); the header then drops its chip, shield and ⋮ so each action is in one place. Changed from the plan: no separate phone sheet. Below 1100px the header already shows every fact and its ⋮ menu is the rail's actions with full keyboard support, so a sheet would duplicate it. The burn explainer moved out of ChatHeader so the chip and the rail open the same dialog. Specs reach actions through a chatAction helper; 09 runs at 1024px since it tests the header's chip and shield.
- 2026-12-04: Pre-existing, logged for the owner: 09-lifecycle never ran on WebKit (its contexts asked for clipboard-write, which WebKit refuses). Only Chromium gets that permission now, and 09 on mobile-safari shows older failures (CDP-only calls, WebKit's Tab skipping buttons, two-tab and return-list timing). Mocked chat specs (05) also race the real local socket on WebKit, which answers "chat gone" and swaps the page mid-test. No gate runs e2e on WebKit; not fixed here.
- 2026-12-04 05:59: jig verify S7: C6 pass
- 2026-12-04: S7 done. Start's timer is four inline choices over a fuse lit as far as the choice (native radios, arrows move them; the Change/Done disclosure is gone). That fuse is ink, not ember, because Start already spends its two accents. The waiting room draws the code once (the header keeps it for screen readers) and a long status gives way to an ellipsis on the timer chip instead of running under the header buttons. /c now asks availability on open, which claims nothing, and says "This chat already has two people, or it has ended." before any Join button; a browser holding a seat skips that check, which 13-z-logic caught. 04-routing's "no request before the tap" became "no claim before the tap" per the plan's decision. Refusal and dead-invite screens carry the wordmark at the top; privacy has its back link at the top.
- 2026-12-04: Correction to the S6 note on WebKit: mocked specs didn't race the socket. WebKit's service worker answered fetches before page.route saw them, so mocked specs reached the real API. playwright.config.ts now blocks service workers (no spec tests the worker); 02 and 05 pass on mobile-safari.
- 2026-12-04 07:39: jig verify S8: C7 pass
- 2026-12-04: S8 done. Dialogs close at once (page live, focus back) and play their exit while CSS display/overlay transitions hold them in the top layer; the sheet's content is kept by a render-phase `leaving` flag, so it isn't rebuilt or scrolled to the top on the way out, and a closed dialog or menu takes no clicks. Safari has no `overlay`, so there it closes without the exit. Menus fade and scale out from where they were. Phone dialogs and Settings are sheets from the bottom edge; the desktop drawer slides from the inline end. Routes cross-fade through React `<ViewTransition>`, and joining carries the invite's code into the chat header (`chat-code`). Safety number leads with Scan or Show QR; "They match. Mark verified." is secondary, after the comparison. Quick-exit help names Esc only on a fine pointer. The @overlay checks were written alongside the code, not before it.
- 2026-12-04: S8 changes from the plan. Toasts and the update banner stay out of the top layer: a toast shown as a popover closed an open menu in Chromium, and anything outside a modal dialog is inert anyway, so Undo or Reload drawn above the scrim would not have worked. openChat.ts, viewTransition.ts and ReportModal.tsx needed no change (React's ViewTransition covers the route; ReportModal goes through Dialog).
- 2026-12-04: S8 fixes found on the way, by the suite and a fresh-context review. /c waits for the availability answer (up to 1.5 s, later answers dropped) before showing Join, so Join never appears and then vanishes under a tap. The log's pin and New messages pill rebind when the log remounts after Take over (callback ref; 09's two-tab test now checks the newest message is in view). Menu attaches its toggle listener and open sync in layout effects: passive effects waited out the route's view transition, and a trigger pressed in that gap opened a menu the late mount effect shut. Test harness: 09 allows service workers (the join notification shows through the worker; S7 had blocked them for all specs), and goToChat's socket goes to a silent stand-in, because the fake chat reaching the real server was refused or rate-limited depending on run order and the page changed under the test.

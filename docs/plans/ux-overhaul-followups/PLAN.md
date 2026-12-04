# Web UX overhaul follow-ups: deferred loupe items and two enhancements

Status: shipped · Tier: brief · Baseline: af9b34e · Updated: 2026-12-04
Now: shipped 2026-12-04 (release 20261204T065733-ea485ca).

## Outcome
The three items the overhaul's after-review deferred are fixed and its two enhancements are built:
the waiting card never scrolls inside itself on a 320×700 phone, the timer chip has a 44 px tall hit
area, Safety number is offered only once there are keys to compare, the ended screens show the
chat's code struck and cooled to ash, and the header fuse cools to ash when they leave. Forced
colours and the WebKit project cover the new states. Live at brnr.ashwinsathian.com.
Done when:
- `npm run check:all` exits 0 (C4)
- `E2E_LOCAL_STACK=1 E2E_BASE_URL=http://127.0.0.1:4175 npx -w brnr-web playwright test tests/e2e/15-overhaul.spec.ts --project=chromium --grep @followup` passes (C1, C2)
- the same with `--project=webkit` passes (C3)
- `node scripts/smoke-prod.mjs` passes after deploy (C5)

## Decisions
- #8, the card at 320×700: remove before shrinking. The card's "Waiting for them to join" line repeats the header's status, so it goes (the session-timer "keep this tab open" line stays); below 760 px tall the card's gaps and code size step down. The 45dvh cap stays for landscape and the keyboard. Reason: the subtractive fix first; a layout rework (card inside the log) would change the waiting room for every phone to fix the shortest.
- #10, the chip: the ellipsis moves from the button to its text spans, so the button no longer clips, and a `::before` extends its hit area to 44 px tall over the header's own height. Reason: the review named the clipping as the blocker; a taller visible chip would push the header past one row.
- #11, Safety number: the rail action and the ⋮ menu item show only once keys are pinned (`encrypted`) and they haven't left, matching the header's shield, which already waits for keys. The dialog keeps its "appears once your keys are exchanged" line for the moment between pinning and groups. Reason: one rule in three places.
- Burned code: the "ended" and "left" screens show the code in mono with a strike that draws across in ember and cools to ash with the flame (`<s>`, read as "Chat CODE, ended"). Reduced motion and forced colours show it struck at rest. Reason: the last thing the chat was is its code; the screen already cools its flame, so the code joins that moment rather than adding a new one.
- Fuse cooling: a registered `@property --fuse-ember` colour carries the fuse's ember; when they leave it transitions to ash over the same 1400 ms as the ended flame, and the tip loses its glow. Reason: a registered colour animates inside the gradient; unregistered custom properties jump.
- Deploy once at the end, as the overhaul did (build = deploy). Reason: owner's original request was plan through ship; code-only change, `scripts/rollback.sh` exists.

## Out of scope
- Real-device iPhone keyboard and Return-as-newline (needs a device).
- The 09-lifecycle WebKit failures logged in the overhaul plan at S6.

## Questions
- None.

## Assumptions
- 760 px is the short-screen threshold (iPhone SE 667, 320×700 and 390×700 fall under it; 390×844 doesn't).
- Showing the code on the ended screen is safe: the code is dead once the chat ends and was on screen a moment before.

## Slices

### S1: Deferred loupe items #8, #10, #11 [done]
Goal: at 320×700 the waiting card's scrollHeight equals its clientHeight and the composer is in view; the chip's hit box is ≥44 px tall and its text still ellipsizes at 320; while waiting, neither the rail nor the ⋮ menu offers Safety number, and both do once paired.
Touch: `brnr-web/src/components/chat/CodeCard.tsx`, `brnr-web/src/components/chat/ChatHeader.tsx`, `brnr-web/src/components/chat/ChatRail.tsx`, `brnr-web/src/ui.css`, `brnr-web/tests/e2e/15-overhaul.spec.ts`
Checks: C1
- Risk: the hit area overlaps the code or nickname line and steals a text selection. Detect: elementFromPoint on the code's centre in the test. Fallback: limit the extension to the status row's block.

### S2: Burned code and the cooling fuse [done]
Goal: the left and ended screens show the struck code; after they leave, the header fuse's computed colour reaches the ash token and its tip has no shadow; forced colours keep both visible.
Touch: `brnr-web/src/pages/ChatRefusal.tsx`, `brnr-web/src/pages/ChatPage.tsx`, `brnr-web/src/ui.css`, `brnr-web/tests/e2e/15-overhaul.spec.ts`
Checks: C2, C3
- Risk: `@property` inside the ink-fuse override resolves the wrong colour. Detect: C2 reads the rail and waiting fuses too. Fallback: set `--fuse-ember` directly in those selectors.

### S3: Review, verify, ship [done]
Goal: fresh-context code review and a loupe pass on the changed screens, findings fixed; docs updated; deployed and smoke-tested.
Touch: `docs/reviews/ux-overhaul-2026-12/after-review.md`, `docs/design-system.md`
Checks: C4, C5
- Risk: deploy breaks live. Detect: C5 smoke. Fallback: `bash scripts/rollback.sh`.

## Log
- 2026-12-04: Plan started at af9b34e.
- 2026-12-04: Approved by agent; no gate applied (code-only, rollback exists; owner asked for these items and the overhaul was plan-through-ship).
- 2026-12-04 11:54: jig verify S1: C1 pass
- 2026-12-04: S1 done. The card lost its "Waiting for them to join" line (the header says it), tightens under 760 px tall and may take 60dvh in portrait; at 320×700 its content was 5 px over the old 45dvh cap with half the screen empty below. The chip clips its text spans, not itself, and a ::before gives it a 44 px tap. Safety number shows in the rail and ⋮ menu only once keys are pinned. Found on the way: the waiting placeholder wrapped out of view at 320 (textarea placeholders ignore text-overflow), so it is now "First message…"; 09-lifecycle's copy assertion follows. The @rail tests' mocked action list drops Safety number, since a mocked chat has no keys; @deferred checks it with real sockets.
- 2026-12-04 11:58: jig verify S2: C2 pass; C3 pass
- 2026-12-04: S2 done. Ended and left screens show the code struck (sr: "Chat code …"); with motion the strike draws across and a burned chat's code cools with its flame; reduced motion and forced colours keep a plain line-through. The fuse's ember is a registered `--fuse-ember` colour on a new `--dur-cool` (1400 ms, also the flame's), so it cools to ash when they leave and, as a side effect, warms from ink to ember when they join instead of jumping. Chromium and WebKit pass.
- 2026-12-04: Fresh-context review (jig-reviewer, blind phase): 2 Important, 7 Nits. Fixed: 07 and 10 still opened Safety number in a mocked chat (the full chromium run confirmed both; 07's safety scan moved to 15's real-socket safety test, 10's backdrop test uses Report); the @ended test could pass without cooling or the drawn strike (now checks the wiped code starts warm and cools, the ::after strike, and forced colours and reduced motion separately); the burned code lost its rise and shifted the stagger; the chip test now checks the code's line keeps its tap; shield, menu and rail agree (no Safety number after they leave); the card scrolled 68 px with the QR open (portrait cap is 75dvh now); the cooling code starts from ink, not ember (accent count). Kept: the placeholder copy change (a real clip at 320, owner told). Firefox 125–127 fuse jumps instead of fading: documented. Touch grew 07-accessibility.spec.ts, 10-ui-foundation.spec.ts and the two docs. @overlay now asserts the no-`overlay` fallback, so it passes on WebKit.
- 2026-12-04 12:32: jig verify S3: C4 pass; C5 pass
- 2026-12-04: S3 done; shipped. Release 20261204T065733-ea485ca is live and smoke passed. Every done-when command passed.

Verdict: ready

# BRNR web UX overhaul: after review (2026-12-04)

Two reviews ran on the finished overhaul (plan: `docs/plans/web-ux-overhaul/PLAN.md`, S1–S8):
a fresh-context code review of the whole diff from f9072aa, and a loupe design review of the
running build and the shots in `after/` (`manifest.json` names each journey). Every Blocker
and Important finding is fixed; what is left is listed under Deferred and Not verified.

## Code review (fresh context)

| Finding | Resolution |
| --- | --- |
| After Take over, the log never followed new messages again (observers bound once to an element that unmounted) | Fixed: the log content is a callback ref; `useLogPin` rebinds and re-pins. 09's two-tab test now checks the newest message is in view. |
| /c: a late availability answer could replace the page after Join showed | Fixed: answers after the 1.5 s cap are dropped. |
| Chromium rebuilt each dialog's content at the start of its exit (scroll lost, effects re-run) | Fixed: `leaving` is set during render, so the sheet is never unmounted. |
| A closing menu or dialog still took clicks | Fixed: `pointer-events: none` on both while closed. |
| Toasts and the update banner in the top layer would be inert under a modal | Removed: they stay in the page. Showing the toast as a popover also closed open menus in Chromium. |
| Privacy | Clean: the code travels only in a POST body; links are http(s) with `noopener noreferrer`. |

Found by the suite on the way: a menu opened before the chat's passive effects ran was shut by
its own mount effect (passive effects wait out the route's view transition); Menu now syncs in
layout effects. Mocked chat specs reached the real socket and were refused by run order; their
socket now goes to a silent stand-in.

## Design review (loupe)

| # | Finding | Impact | Resolution |
| --- | --- | --- | --- |
| 1 | Queued bubble text at 2.8:1 (opacity 0.6) | Blocker | Fixed: queued is the ash fill, full opacity. Checked in 15 @start. |
| 2 | Waiting header chip truncated at 390 | Major | Fixed: wide or narrow by the status row's own width (container query). Checked in 15 real sockets. |
| 3 | After they leave, the rail still offered a live chat, and Wipe twice | Major | Fixed: the rail says "They left" and keeps Quick exit, Settings and Report; the footer owns Wipe now and Start a new chat. Checked in 15 real sockets. |
| 4 | Share and Copy offered twice while waiting | Minor | Fixed: the card owns them; the header's share and the rail's copy step aside. |
| 5 | "Write the first message…" after a message was queued | Minor | Fixed. |
| 6 | Leave in the confirm looked like Stay | Minor | Fixed: danger, as in the rail and menu. |
| 7 | Route cross-fade overprinted both pages | Minor | Fixed: the new page waits for the old to fade. |
| 9 | Privacy address widened the page at 200% text | Minor | Fixed: policy links wrap. |
| 12 | Settings spacing, helper size, theme radios wrapping 2 + 1 | Polish | Fixed: one column, 14 px helper, gap between toggles. |

Own review of the shots, also fixed: four ember elements in the desktop waiting room (code,
Share link, two fuses) and three with View once armed. The rail's fuse is now ink, the header's
fuse is ink until they join, and Send is ink while armed. 07 now counts at 1440, so the rail
is included. The fuse tip no longer falls off the screen edge.

Precache was 808 KiB against an 800 KiB budget. The display face is now pinned to weight 700
(37 kB, was 77; every display use is 700), so precache is 770 KiB. The font preload had matched
nothing since S1 renamed the file; it is fixed, and `scripts/web-gates.mjs` now fails if the
build doesn't preload exactly two fonts.

Distinctiveness (loupe): distinctive; slop scan clean.

## Deferred, with reasons

- **The code card scrolls inside itself at 320×700** (loupe #8, Minor). The one-seat warning and
  the join notification are below the card's fold. This needs a layout decision for very short
  phones; 390 and up are fine.
- **The timer chip's hit area is 24 px tall** (loupe #10, Minor). It passes WCAG 2.5.8. A larger
  hit area needs the chip's ellipsis clipping moved off the button.
- **Safety number shows before there are keys to compare** (loupe #11, Minor). It stays in both
  the rail and the menu, which keeps the two consistent; the dialog says when there is nothing
  to compare yet.
- **Enhancements, not built:**
  - the struck, burned code on the ended screens;
  - the header fuse cooling to ash when they leave.

## Not verified

- **Safari and WebKit:**
  - The dialog exit and the menu exit (no `overlay`; dialogs should close without their exit).
  - The route and code view transitions.
  - The pending style.
  - 09-lifecycle has pre-existing WebKit failures, logged in the plan at S6.
- **Real devices:**
  - The iPhone keyboard with the visual-viewport fit.
  - Return as a newline on touch.
- **States not covered:**
  - Forced colours and increased contrast were not re-run after S8.
  - Offline, reconnect and toast states were not driven in the loupe run.
- **The deploy:** smoke is C9.

## Follow-ups (2026-12-04, plan `docs/plans/ux-overhaul-followups/PLAN.md`)

The Deferred list above is done:

- **#8:** the card no longer repeats "Waiting for them to join" (the header says it). Under
  760 px tall it tightens and, in portrait, may take 75dvh. At 320×700 it never scrolls inside
  itself, with the QR open too.
- **#10:** the chip's text spans clip, not the button. A `::before` gives it a 44 px tall tap
  and leaves the code's line and the back button their own taps.
- **#11:** Safety number shows in the shield, the ⋮ menu and the rail only while there are keys
  to compare and they are still here.
- **Burned code:** the ended and left screens strike the chat's code. A burned chat's code cools
  from ink, not ember, to keep the accent count.
- **Cooling fuse:** the fuse's ember is a registered colour. It cools to ash when they leave and
  warms from ink when they join; before, it jumped.
- **Found on the way:** the waiting placeholder wrapped out of a 320 px field and is now "First
  message…". Two mocked specs (07, 10) opened Safety number in a chat with no keys. Its axe scan
  moved to a real-socket test.
- **WebKit:** the follow-up tests and the @overlay tests now run on WebKit. Without `overlay`,
  dialogs and menus close at once with no exit, and the page takes keys. The tests assert that
  fallback where `overlay` is unsupported.

Still not verified: real-device iPhone keyboard and Return-as-newline; screen-reader output for
the struck code (it reads "Chat code …"); Firefox 125–127, where the fuse switches without its
fade.

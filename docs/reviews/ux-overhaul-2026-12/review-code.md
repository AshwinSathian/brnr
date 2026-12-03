# BRNR web: code-level review of design system, motion and interaction

Date: 2026-12-04. Scope: `brnr-web/src/index.css`, `src/ui.css`, `src/components/ui/*`,
`src/components/chat/*`, `src/pages/*`, `src/App.tsx`, `SettingsDrawer.tsx`, `ReportModal.tsx`,
`docs/design-system.md`, `docs/voice.md`, `scripts/web-tells.sh`, `src/styles/contrast.test.ts`.
Method: I read the code only. Nothing was run, rendered or tested, so each runtime claim below is
inferred from the code. Items marked **verify** need a device check (the live-review agent can do it).
Browser floor is from `vite.config.ts:58`: Chrome 123, Safari 17.5, Firefox 125.

Owner constraints respected throughout: no focus rings (hover tint on `:focus-visible`, forced
colours keep Highlight), they/them copy, `contrast.test.ts` must keep passing, accent allowlist.

---

## 1. Top findings (ranked by perceived-quality impact)

| # | Finding | Evidence |
|---|---|---|
| 1 | The log never re-pins to the bottom when it shrinks. Typing status appearing, the composer growing to 5 rows, the view-once hint, the action bar and the iOS keyboard (`--vvh`) all shrink `.chat-log` and keep `scrollTop`, so the last message slides under the fold. Auto-scroll fires only on `messageCount`/`isNearBottom` changes. **verify** | `ChatPage.tsx:219-221`, `ChatPage.tsx:577-585`, `ui.css:862` (`min-block-size: 0`), `Composer.tsx:64-73` |
| 2 | Your own sent message doesn't scroll you down if you were reading history. It raises the "New messages" pill for your own text. | `ChatPage.tsx:215-221` (no `mine` branch) |
| 3 | Opening a chat smooth-scrolls through the whole history, because the first effect runs with `isNearBottom=true` and `behavior: "smooth"`. | `ChatPage.tsx:208,219-221` |
| 4 | Short chats sit at the top under the header, not the bottom next to the composer. Nothing pushes `.msg-list` down. | `ui.css:652-661, 819` |
| 5 | New messages don't animate in at all, while leaving messages get a 600 ms burn. Arrival is the most frequent event in the app and it's the one with no motion. | `MessageBubble.tsx:145-152`, no rule in `ui.css` |
| 6 | Nothing animates out except burned bubbles. Dialogs only render children while `open`, so an exit animation can't be added. Menus, toasts, the jump pill and the update banner appear and vanish in a single frame. | `Dialog.tsx:103`, `ui.css:183,217,220-233,297,664` |
| 7 | The drawer only fades (`fadeIn`). It never slides from the inline end. The mobile bottom sheet rises 8px instead of coming up from the screen edge. | `ui.css:217`, `ui.css:183,188-199`, `index.css:270-273` |
| 8 | No control has a pressed (`:active`) state. The only `:active` in the codebase is the discreet-mode reveal. Taps give no feedback on any button, send included. | `grep :active` → `ui.css:873` only |
| 9 | The global reduced-motion rule (`!important` on duration and delay) overrides the designed fallbacks. The burn's "opacity only, 120 ms" becomes 0.01 ms (the ghost blinks out). The spinner's 1 s delay becomes 0 s, so a frozen ring segment shows at once. | `index.css:284-291` vs `ui.css:932-934`, `ui.css:59`; doc `design-system.md:65-66` |
| 10 | In standalone PWA mode on notched phones, the chat page is taller than the screen. `--vvh` is the full visual-viewport height, yet it's placed under `#root`'s `padding-top: safe-area-top`. The effect runs in every browser, not only iOS as its comment says. **verify** | `ChatPage.tsx:263-275`, `ui.css:883`, `index.css:187-195` |
| 11 | Composer sets `data-armed` and its comment says "the field itself shows the armed state", but no CSS selects `[data-armed]`. In view-once mode the field looks unarmed. | `Composer.tsx:107,135`; no match in `ui.css` |
| 12 | Hover tints aren't gated by `(hover: hover)`, so on iOS an icon button stays tinted after a tap. With no focus rings, that sticky tint looks the same as keyboard focus. Only the discreet-mode rules gate it. | `ui.css:79,247,261,314,446,683,835,860,981` vs `ui.css:877` |
| 13 | The jump pill sits at a fixed `inset-block-end: 5rem`, but the composer's height varies (1–5 rows, hint, counter). The pill floats or overlaps the composer. | `ui.css:664-682` |
| 14 | Toasts and the update banner aren't in the top layer, so they render under any open `<dialog>`. The code works around this (the safety dialog has its own status line) instead of fixing it. z-indexes are ad hoc: 1/50/100/2000/3000. | `ui.css:275,569,670,409`; `SafetyNumberDialog.tsx:31` |
| 15 | Bubble geometry lives in TSX (`B=18, T=5`). The typing bubble uses different radii (16/4) and the ghost 18px. Three shapes for one "bubble". | `MessageBubble.tsx:42-48`, `ui.css:787-788`, `ui.css:927` |
| 16 | Colours are sRGB hex. Tints copy the accent's RGB by hand (`rgba(168,54,27,.12)`), so changing the accent silently desyncs four tokens. The ember→ash steps are hand-picked hex rather than one interpolation. | `index.css:44-57` |
| 17 | The "cool" ember animates `filter: drop-shadow(0 0 10px var(--accent))`, which is a glow. `design-system.md:75` bans glows, but `web-tells.sh:21` only greps for `emberGlow`, so it passes. | `ui.css:953-957`, `scripts/web-tells.sh:21` |
| 18 | Desktop is a stretched phone. One 45rem column; the header border is a 45rem line floating in the middle of a 1440px screen. No container queries. The only breakpoints are 40rem (dialogs) and 24rem (chips, safety grid). | `ui.css:643-651,406-421,185-199,809,960` |
| 19 | Dead or duplicated CSS (details in §6): `.chip`, `.banner-danger` are unused; `.typing` margin and padding are always overridden; `.msg-meta` is declared 3 times; `.chat-header-id`, `.chat-header-status`, `.chat-page` and `.bubble` twice each. The file is ordered by delivery phase ("Phase 4/5/7"), not by component, so bubble rules are spread over 4 places. | `ui.css:447,148-150,777-789 vs 863,723/824/913,422/887,426/889,642/883,458/823/896` |
| 20 | Page-scoped class names act as primitives. `.start-row` is the button row in CodeCard and SafetyNumberDialog. `.ended-title` is the h1 on 5 screens. `.toggle-label` is the strong label in 5 places. `.start-label` is used only in ReportModal. `.dialog-title` and `.doc-h2` repeat the same 5 declarations. The code size `clamp(...) + .08em` appears 3 times. | `CodeCard.tsx:38`, `SafetyNumberDialog.tsx:79`, `JoinPage.tsx:51,72`, `EmptyState.tsx:10`, `ReportModal.tsx:113,129,139`, `ui.css:180/712, 423/605/751` |
| 21 | Ten bespoke button classes each restate the hover tint: `.icon-btn`, `.toast-close`, `.msg-actions-btn`, `.send-btn`, `.jump-btn`, `.action-bar-btn`, `.chip-btn`, `.return-row`, `.menu-reaction`, `.link-btn`. There's no IconButton primitive, and icon sizes are 7 ad-hoc numbers (12/14/16/18/20/32/40). | `ui.css` passim; `size={..}` counts: 12×14, 14×3, 16×40, 18×10, 20×6, 32×1, 40×11 |
| 22 | Possible accent-allowlist breach. In the waiting room, once text is typed, the view has Share link (primary), the accent code and the enabled send button: 3 accent elements against a limit of 2. **verify** with `07-accessibility`. | `CodeCard.tsx:35,39`, `ui.css:539,754` |
| 23 | Stale docs and comments. `design-system.md:41` still lists "the focus ring" as an accent use. `contrast.test.ts` says "the focus ring" for `--accent` ≥ 3:1. `App.tsx:67-71` is an orphaned RouteFocus doc comment sitting above `LaunchLinks`. | as cited |

Smaller items:
- Two stacked `Toggle`s inside `.card` have zero gap between them (`.card` isn't a flex column; `SettingsDrawer.tsx:73-84`, `ui.css:96-101`).
- The radio chip's checked state switches to weight 600, so the label shifts width (`ui.css:394`).
- Toggle animates `inset-inline-start` (layout) rather than `translate` (`ui.css:360`).
- `.chat-log[data-burning]` animates `background-position` over the whole log for 1 s, which repaints every frame (`ui.css:941-946`).
- Start page has no inline safe-area padding, so landscape notches can clip it (`ui.css:598`).
- The drawer uses `100dvh` while the chat uses `--vvh` (`ui.css:205`).
- Only WebKit scrollbar pseudo-elements are styled; there's no standard `scrollbar-width`/`scrollbar-color` (`index.css:234-236`).

---

## 2. Token architecture

What's right:
- One file of tokens. `light-dark()` pairs with `color-scheme` set by `data-theme` (`index.css:33-115`).
- `prefers-contrast: more` and `forced-colors` remap tokens instead of components (`index.css:117-155`).
- A contrast test reads the real CSS. Logical properties everywhere.

Problems:
- **Colour space.** All values are hex or rgba (`index.css:36-57`). Tints duplicate RGB by hand (`--accent-tint`, `--selection`, `--danger-tint`). The four bubble steps were tuned by eye rather than interpolated, so the "ember → ash" ramp isn't perceptually even.
- **Test coupling.** `contrast.test.ts:37-49` `parseColor` accepts only `#rrggbb`, `rgba()` and `transparent`. Any OKLCH or `color-mix()` token throws, so a migration must extend the parser first. An OKLCH→sRGB conversion is about 15 lines. `color-mix` would need a mixer, so prefer literal `oklch(L C H / a)` for tints.
- **Relative colour syntax** (`oklch(from var(--accent) l c h / .12)`) needs Safari 18 and Firefox 128, above the floor. `color-mix(in oklch, …)` is within the floor but the test can't parse it. So literal OKLCH it is.
- **Scales.**
  - Space: `--sp-1..12` is fine. Off-scale values: `2px` (`ui.css:414,471,718,723`, `--msg-gap-grouped`), `0.625rem` (`ui.css:510`), `5rem` (`ui.css:666`), `0.1875rem`/`1.25rem` thumb (`ui.css:354,363`).
  - Radius: `--r-*` exists, but bubbles (18/5), typing (16/4), ghost (18px), glyph (5px) and scrollbar (4px) bypass it.
  - Type: six steps. `.ended-title` uses `line-height: 1.1` and `.safety-grid` uses `1.6` with its own clamp. Code type is restated 3×.
  - Elevation: `--shadow-md`/`--shadow-lg` only. That's fine, because dark mode correctly leans on `--panel2` plus `--edge`.
  - z-index: no tokens. 1/50/100/2000/3000 are scattered.
- **Missing tokens:** icon sizes, bubble radii (`--r-bubble`, `--r-tail`), easing for "in-out", a spring curve, enter/exit durations, z or layer tokens (or none, if everything floating moves into the top layer), and `--hit-sm` for the 28/32px icon buttons.
- **Duplication:** `--header-h: 56px` is in px while everything else is rem, and the header grows past it when the status line wraps, so the toast offset in `ui.css:273` is wrong at large text. The comment on `--motion-chat-burn` says it must match `CHAT_BURN_MS` in TS: two sources of truth (`index.css:100`, `MessageList.tsx:121-125`).

## 3. Motion system

Inventory (from code):

| Event | Today | File |
|---|---|---|
| Message arrives / is sent | nothing | — |
| Message leaves (burn) | 600 ms mask + `@property --burn`, 50 ms stagger, cap 400 ms | `ui.css:916-931`, `MessageList.tsx:182-222` |
| Whole chat burns | 1 s background sweep, then ended screen staggers 60 ms | `ui.css:937-957` |
| Dialog enter / exit | `rise` 8px 200 ms / none | `ui.css:183` |
| Drawer enter / exit | `fadeIn` / none | `ui.css:217` |
| Menu enter / exit | none / none | `ui.css:220` |
| Toast enter / exit | `fadeIn` / none, siblings jump | `ui.css:297` |
| Jump pill, update banner, action bar, typing status | none (instant mount, layout shift) | `ui.css:664,565,841,862` |
| Route change | none (hard swap, `Suspense fallback={null}`) | `App.tsx:158` |
| Theme change | instant | `App.tsx:18-38` |
| Bubble ageing step | background 120 ms | `ui.css:896` |
| Typing dots | 1.2 s loop, opacity only | `ui.css:790-796` |
| Toggle | `inset-inline-start` 120 ms | `ui.css:360` |
| Pressed states | none | — |

- **Curves:** `--ease-out` (expo-ish 0.22,1,0.36,1) and `--ease-in`. There's no in-out curve for things that move in place, and no spring.
- **Durations:** 120 / 200 / 600 / 1000, plus literals 1400 ms (`ui.css:957`), 160 ms (`TypingIndicator.tsx:8`) and 50 ms (`MessageList.tsx:205`).
- **Reduced motion** is two systems that disagree: the global kill switch (`index.css:284`) and per-component fallbacks (`ui.css:880,932,947`). The global `!important` wins, so the per-component ones are dead (finding 9). JS also checks `matchMedia` separately in 2 places (`MessageList.tsx:202`, `ChatPage.tsx:116`).
- **Platform features in use:** Popover API for menus, native `<dialog>`, `@property`, `dvh`, `text-wrap: balance`.
- **Platform features not used** (grep found none of them):
  - `@starting-style` and `transition-behavior: allow-discrete`: Chrome 117 / Safari 17.4 / Firefox 129. Gives enter and exit for popover and dialog with no JS; Firefox 125–128 just doesn't animate.
  - `linear()` easing: Chrome 113 / Safari 17.2 / Firefox 112, so it's within the floor. Gives real spring curves.
  - View Transitions API (same-document): Chrome 111 / Safari 18; progressive. Important: React Router's `viewTransition` option works only in data and framework modes. This app uses `<BrowserRouter>` (declarative), so call `document.startViewTransition` directly. `openChat()` (`lib/openChat.ts:7`) is the single choke point for entering a chat.
  - Anchor positioning: Safari 26 and newer Firefox only, so keep `placeMenu` and use `@supports (anchor-name: --a)` as a progressive replacement later. Not worth it now.
  - Scroll-driven animations: no compelling use here. Skip.
  - `interpolate-size: allow-keywords`: Chrome only. Could animate the TTL disclosure and QR reveal height. Low value. Skip.
  - `field-sizing: content`: would delete `Composer.tsx:64-73`, but Safari and Firefox support isn't in the floor. Keep the JS.

## 4. Primitives

| Primitive | API | Issues |
|---|---|---|
| `Button` | variant, block, loading, icon, iconEnd | Good: busy keeps focus. No `size`. No pressed state. On `.btn-primary`, focus-visible only shifts to `--accent-hover`, a small luminance step, so keyboard focus is barely visible (WCAG 2.4.7 risk under the no-ring rule). |
| `Dialog` | open, onClose, title, variant center\|drawer, wide, returnFocus, hideClose | Solid focus handling. Children unmount on close, so no exit animation. The "parent refused" re-open via rAF is clever but fragile. `variant` is a modifier class; `.dialog-center` and `.dialog-drawer` exist only through the template string. |
| `Menu` | Popover-based, roving arrows, swallow-click | Good. No enter/exit. JS placement, re-measured only on open, closed on scroll/resize (fine). |
| `Toast` | single region, pause on hover/focus, one action | Not in the top layer. No exit. `.toast-success`/`.toast-info` icon rules are identical (`ui.css:302-303`). |
| `Toggle`, `RadioGroup` | native inputs | Good semantics. Toggle thumb animates layout. RadioGroup weight shift. |
| `QrCode` | fine | Hard-coded `#fff`/`#000` in CSS is correct, since QR must stay dark on light. |

Gaps:
- **IconButton.** Covers `.icon-btn`, `.toast-close`, `.msg-actions-btn`, `.send-btn`, `.jump-btn`. One component with `size: sm|md` and a `tone`.
- **Sheet.** The `<40rem` dialog is half a sheet (no edge slide, no grabber). Leave it as a `Dialog` variant, not a new component.
- **Title / Code text styles.** `.title` replaces `.ended-title`, `.dialog-title` and `.doc-h2`; `.code` replaces three copies.
- **Stack / Row layout utilities.** `.row` replaces `.start-row` and `.dialog-actions`.
- **Tooltip and Skeleton.** Not needed. The app has no loading lists, and every label has its words.

## 5. Layout

- **Viewport.** `#root min-height: 100dvh` combined with `.chat-page block-size: var(--vvh, 100%)` and a safe-area top padding overflows in standalone PWA mode (finding 10). `interactive-widget=resizes-content` (`index.html:5`) covers Chromium. The iOS path follows `vv.height` but not `vv.offsetTop`, so if iOS pans the layout viewport on focus, the header can scroll away. **verify** on iPhone.
- **Safe areas.** Handled in the header (via `#root`), composer, dialog sheet, drawer and chat column inline. Missing: start page inline, toasts inline.
- **Container queries.** None. The header chip `@media (width < 24rem)` is effectively a column query. It's fine today, because the column is only narrower than the viewport above 45rem.
- **Desktop.** One centered 45rem column. The header and composer borders stop at the column edge, which reads as a phone mock. Cheapest fix: make `.chat-page` the full-bleed surface that carries the header and composer borders, and put the 45rem limit on their inner content (or draw `border-inline` on the column at ≥ 64rem). A two-pane layout (code card or safety in a side panel) isn't needed for a 1:1 burner chat.

## 6. Chat rendering

- **Grouping.** Same sender within 2 min (`MessageList.tsx:12,26-41`). Clean and pure.
- **Tails.** Corner reduction 18→5 on the joined side. Fine, but it belongs in CSS (`.msg-first`/`.msg-last` + `data-mine`), not inline styles. That also lets the typing bubble and the ghost share it.
- **Timestamps.** Last bubble of a run only, tabular figures, plus the burn glyph. Good.
- **Scroll anchoring.** Findings 1–4. Root cause: the log is a top-anchored scroller with JS chasing the bottom on a few triggers. Smallest robust fix: `display: flex; flex-direction: column-reverse` on `.chat-log` with the existing content wrapped in one child. The browser then keeps the bottom pinned through every resize (typing, composer, keyboard, action bar) and short chats sit at the bottom.
  - Code this deletes: the smooth-scroll-on-mount problem and most of the effect at `ChatPage.tsx:211-221`.
  - Still needed: "jump to latest" (now `scrollTo({top: 0})`) and the near-bottom test (now `scrollTop > -120`).
  - DOM order and `role=log` are unchanged.
  - The fallback, if reverse scrolling misbehaves in some browser, is a `ResizeObserver` on the log that re-pins when `isNearBottom`. **verify** either way.
  - Always scroll on your own send.
- **Jump pill.** Make it `position: sticky; inset-block-end: var(--sp-3)` inside the log, so it rides the log's edge whatever the composer's height. Delete the 5rem.
- **Performance.** Memoised bubbles, one IntersectionObserver, one shared Menu, stable callbacks (well done). `buildRows` is O(n) per change, which is fine. Not needed: virtualisation or `content-visibility`. Message count is bounded by the chat lifetime.

### Dead / duplicate CSS (exact)

- Unused selectors: `.chip` (`ui.css:447`), `.banner-danger` and `.banner-danger .banner-icon` (`148,150`). `.invite` (`JoinPage.tsx:67`) and `.msg-theirs` have no CSS (harmless markers). `[data-armed]` has no CSS (a bug, finding 11).
- Always overridden: `.typing` `margin-block-start` and `padding` (`ui.css:782-784`) are overridden by `.typing-status .typing` (`863`), its only use.
- Declared more than once: `.msg-meta` (`723`, `824` no-op `min-block-size: 0`, `913`), `.chat-header-id` (`422` then `887`), `.chat-header-status` flex-wrap (`426`, `889`), `.chat-page` block-size (`642`, `883`), `.bubble` overflow-wrap (`458`, `823`).
- Redundant with the global rule: `ui.css:880` (discreet reduce).
- Identical declarations: `.dialog-title` ≡ `.doc-h2` minus margin; `.start-code` ≡ `.code-card-code` font; `.toast-success .toast-icon` ≡ `.toast-info .toast-icon`.

---

## 7. Proposal: design system v3

### 7.1 Tokens (OKLCH, same roles, same contrast pairs)

Method:
- Convert each existing hex to OKLCH, keeping L as measured. Contrast stays where it is, and the test passes before any visual change.
- Then make the ember→ash bubble ramp one interpolation: fixed L for contrast with `--on-bubble-mine`, chroma falling to near 0, hue drifting 35→50.
- Tints become `oklch(L C H / a)` literals taken from their parent token.
- Extend `contrast.test.ts` `parseColor` with an `oklch()` → linear sRGB → sRGB conversion (OKLab matrices, about 15 lines) and keep rejecting anything else.
- The values below are approximate starting points. Each must be re-measured by the test.

```
--bg            light-dark(oklch(97.4% .008 50),  oklch(14.8% .006 50))
--panel         light-dark(oklch(94.9% .011 50),  oklch(18.0% .009 50))
--panel2        light-dark(oklch(91.6% .015 45),  oklch(21.0% .013 50))
--panel-hover   light-dark(oklch(88.9% .019 45),  oklch(25.4% .018 45))
--text-primary  light-dark(oklch(20.5% .02 45),   oklch(95.0% .012 50))
--text-muted    light-dark(oklch(44.0% .045 40),  oklch(66.0% .035 50))
--border        light-dark(oklch(85.0% .03 40),   oklch(25.0% .02 45))
--border-control light-dark(oklch(56.5% .045 40), oklch(54.5% .045 45))
--accent        light-dark(oklch(48.5% .155 35),  oklch(68.5% .205 35))
--accent-hover  light-dark(oklch(42.5% .135 35),  oklch(73.0% .18 38))
--accent-tint   light-dark(oklch(48.5% .155 35 / .12), oklch(68.5% .205 35 / .12))
--bubble-mine-{0..3}: L fixed per scheme (light ≈ 48%, dark ≈ 40%), C = .155·(1 − step/3)+.01, H = 35 + 5·step
--danger, --success: convert as-is (hue 355 / 150)
--r-bubble: 1.125rem; --r-tail: .3125rem
--icon-sm: 1rem; --icon-md: 1.25rem; --icon-lg: 2.5rem   (16/20/40; drop 12/14/18/32)
--hit: 2.75rem; --hit-sm: 2rem
--header-h: 3.5rem
```

Drop the z-index tokens entirely by moving everything floating into the top layer: toasts and the update banner become `popover="manual"`. In-page stacking then needs only `1` (sticky header, jump pill).

### 7.2 Motion spec

```
--ease-out:    cubic-bezier(.22, 1, .36, 1)     /* enter */
--ease-in:     cubic-bezier(.4, 0, 1, 1)         /* exit, burn */
--ease-inout:  cubic-bezier(.65, 0, .35, 1)      /* move in place */
--spring:      linear(0, .009, .035 2.1%, .141 4.4%, .723 12.9%, .938 16.7%, 1.017 20.6%, 1.043 24.1%, 1.035 28.4%, 1.007 37%, .998 46.3%, 1)  /* ~4% overshoot, press release and pill only */
--spring-flat: linear(0, .05 3%, .2 7%, .45 13%, .7 21%, .86 30%, .95 42%, .99 60%, 1)  /* no overshoot, panels */
--dur-press 90ms  --dur-micro 120ms  --dur-enter 220ms  --dur-exit 140ms  --dur-sheet 300ms  --dur-burn 600ms
```

`--spring` adds a small overshoot. `design-system.md:66` says "no overshoot", so the owner chooses: keep `--spring-flat` everywhere, or allow ≤ 4% on press and the jump pill only.

Choreography rules:
1. Exit = 0.6 × enter, using `--ease-in`.
2. Only `opacity`, `translate`, `scale`, `clip-path` and `mask` move. Never animate layout.
3. One thing moves per event. Siblings don't stagger, except the burn and the ended screen.
4. Enter direction comes from where the thing lives: the sheet from the bottom edge, the drawer from the inline end, a menu scales from its anchor corner (0.96 → 1), a new bubble rises 6px from the composer side.
5. Reduced motion: delete the global `*` kill switch. Each animation declares its own reduced form, using opacity at `--dur-micro`. Durations go through tokens, so a single `@media (prefers-reduced-motion: reduce) { :root { --dur-enter: 120ms; --dur-sheet: 120ms; … } }` plus `translate: none` in the keyframes covers almost everything.
6. Nothing loops on an idle page (keep the existing rule).

### 7.3 Primitives

Keep: `Button` (add `:active` press using `--dur-press`; make focus-visible underline the label so it's visible without a ring), `Dialog` (keep the sheet mounted until the `close` transition ends; exit via `@starting-style` plus `allow-discrete` on `display, overlay`), `Menu`, `Toast` (`popover="manual"`, enter and exit), `Toggle` (thumb on `translate`), `RadioGroup` (checked state via border and inset fill; no weight change).

Add: `IconButton` (`size sm|md`, replaces 5 classes) and text styles `.title`, `.code`, `.label-strong`, `.row`, `.stack`. Rename `.start-row` → `.row`, `.ended-title` → `.title`, `.toggle-label` → `.label-strong`.

Not adding: Tooltip, Skeleton, Sheet component.

### 7.4 Minimal change set, ordered by payoff per line

1. **Bottom-anchored log.** `.chat-log { flex-direction: column-reverse }` with one wrapper child. Always scroll on own send. No smooth scroll on mount. Sticky jump pill. Fixes findings 1–4 and 13; net deletion in `ChatPage.tsx`. **verify** on iOS Safari, Firefox and Chrome.
2. **Message enter.** About 4 lines of CSS:
   ```css
   .msg-list[data-live] > .msg {
     transition: opacity var(--dur-enter) var(--ease-out), translate var(--dur-enter) var(--ease-out);
     @starting-style { opacity: 0; translate: 0 6px; }
   }
   ```
   Set `data-live` on the list after first paint so history doesn't animate in.
3. **Exits for popover and dialog** via `@starting-style` plus `transition-behavior: allow-discrete` on `display` and `overlay`; `::backdrop` fades. Drawer slides from the inline end; the `<40rem` sheet from the bottom. Dialog keeps children mounted until closed. About 30 lines of CSS and a small change in `Dialog.tsx`.
4. **Press states.** `:where(.btn, .icon-btn, .send-btn, .menu-item, .return-row):active { scale: .97 }` with `--dur-press`, and gate every hover tint with `@media (hover: hover)`.
5. **Reduced motion.** Replace `index.css:284-291` with token overrides so the designed 120 ms fallbacks and the 1 s spinner delay survive.
6. **Fix `--vvh` overflow.** Set `--vvh` on `#root` (or subtract the safe area), and only when `vv.height !== innerHeight`.
7. **Toasts and update banner into the top layer** (`popover="manual"`). Delete z-indexes. Toasts become readable over dialogs.
8. **Composer armed state.** One rule: `.composer-field[data-armed] { border-color: var(--accent); background: var(--accent-tint) }`. Check the accent count.
9. **Route view transitions** in `openChat()` and back navigation: `document.startViewTransition?.(() => flushSync(() => navigate(...)))`. Name the code (`view-transition-name: chat-code`) on the Join page and CodeCard so it morphs. Progressive: Safari 18+ and Chrome.
10. **Delete and dedupe CSS** (§6), move bubble radius to CSS, reorder `ui.css` by component, drop the `cool` glow (cool the colour only), and fix the stale docs (`design-system.md:41`, the `contrast.test.ts` comment, `App.tsx:67-71`).
11. **OKLCH migration**, test parser first. Lowest perceived payoff. Do it last, and only if the ramp re-tune is wanted.

Deliberately not proposed: anchor positioning (outside the floor), scroll-driven animations, `interpolate-size`, `field-sizing` (outside the floor), virtualisation, a two-pane desktop layout.

# Plan review round 2: UI components, tokens, motion (2026-10-27)

This review was adversarial. Its token values were re-checked with loupe `contrast.py`. The final values live in PLAN Appendix A; this file keeps the reasoning and component detail the plan only summarises.

## Top findings against v1
1. Light danger `#C0392B` is ΔE 2.6 from light ember `#C94021`, and it fails on panel2 (4.08:1).
2. Pink `#FF6B8A` is ΔE 8.8 from ember, with a luminance ratio of 1.13. It looks identical in greyscale and reads as a second accent.
3. A solid ember sent bubble with charcoal text passes WCAG at 6.40:1 but reaches only APCA Lc 47, which is unreadable for long text. Use `#9A3119` with `#F5EDE8` instead (6.42:1, Lc 78.8).
4. v1's muted values fail on tints over panel2. Light success `#1E7A3A` fails on panel2 (4.04).
5. Inputs and the toggle-off state fail 1.4.11: `--border` is about 1.2–1.4:1. A `--border-control` token is needed.
6. `--warning` and `--receipt` should go. Ember, amber and danger shared one 30° hue band.
7. Global CSS defects:
   - `input, textarea {outline:none}`;
   - a `:focus-visible` border-radius that reshapes controls;
   - `overflow-x:hidden` on html and body, which masks 1.4.10;
   - ungated `scroll-behavior:smooth`;
   - `user-select:none` on the code card;
   - an inline `<style>` in `index.html` that hard-codes a dark body;
   - no `color-scheme`.
8. Inline styles can't carry hover, focus-visible, disabled, forced-colors or prefers-contrast states. The 14 JS hover hacks ignore keyboard focus. Move to `src/ui.css` classes.
9. `docs/design-system.md` documents brnr-mobile. Add a Web section and mark the mobile sections paused.
10. `<ol role="log">` is invalid. Use `<div role="log">` wrapping `<ol>`.
11. Ash & Ember on its own sits close to the slop-catalog second-layer default (near-black plus one vermilion accent). It escapes only through the strict accent allowlist. Never add a display serif.

## Browser floor
Chrome/Edge 123, Safari 17.5, Firefox 125. These give the Popover API, `light-dark()`, `<dialog>`, `:focus-visible` and Web Locks. Don't use anchor positioning, View Transitions, `closedby` or `:has()`.

## Verification helper
`src/styles/contrast.test.ts` regex-parses `--x: light-dark(#a,#b)` from `index.css`, composites the tints over their real surfaces, and asserts every Appendix A pair: 4.5:1 for text, 3:1 for non-text. It runs for dark, light and more-contrast.

## Component details beyond Appendix C
- **Menu (Popover API).** Top-layer popovers don't follow their trigger:
  - position from `trigger.getBoundingClientRect()` on `beforetoggle`;
  - flip upward when space below is short;
  - `hidePopover()` on log scroll and on resize.
  Focus return on Escape, item activation and dialog close uses an explicit `.focus()`, never UA restoration.
- **Dialog.** Native `showModal()` makes the rest of the page inert, which also silences toast live regions. While a dialog is open, show status inline. Store `document.activeElement` on open. If it's disconnected on close, focus the `returnFocus` prop instead.
- **Toggle.** `<input type=checkbox role=switch>`, visually hidden but stretched over the track so it is the hit area. Focus ring via the sibling selector `input:focus-visible + .track`. Under forced colors the track gets `forced-color-adjust:none`: border ButtonText, checked background Highlight.
- **Buttons.** Use `min-block-size`/`min-inline-size` 2.75rem, never a fixed `height` (it clips at 200% text). Loading uses `aria-busy` + `aria-disabled`; `disabled` drops focus to body.
- **Codes.** Mono `--text-xl` 500, +0.08em, grouped in CSS gaps; the text holds no spaces or dots. Copy writes the raw 12 characters. Input is one visible native `<input>`; the fake segmented input is deleted.
- **Safety digits.** 12 `<span>` groups in a `repeat(4,auto)` grid that becomes 3 columns below 18rem. No `white-space:pre`, which overflows at 320px.
- **Message states.**
  - There is no "delivered" state in the protocol (only `peerSeenMessageId`), so never render one.
  - Queued: transparent fill with a `--border-control` outline.
  - Failed: dashed 1.5px `--danger`, with "Not sent" and Retry/Delete buttons below.
  - Unreadable: panel2, muted italic.
  - Received bubbles get no expiry steps.
- **Logical properties only** in new CSS. Directional icons mirror with `:dir(rtl) .icon-dir{transform:scaleX(-1)}`.
- **index.html.** The light-aware inline style plus two `theme-color` metas with `media`. For a forced theme, JS sets the metas from the computed `--bg`, so no hex lives in TSX.

## Motion details
- **Keyframes deleted:** `page-enter`, `bubbleIn`, `scaleIn`, `statusPulse`, `pulse`, `blink`, `emberGlow`, `shimmer`, `wipeFlash`, `expandPulse`, the `toastIn`/`Out` scale, the send-button scale, and every `transition: all`.
- **Burn (600ms):**
  - 0–360ms: background to ash, text to transparent (`--ease-in`);
  - 240–600ms: opacity to 0, and the row collapses via `grid-template-rows: 1fr → 0fr` on the `<li>` wrapper;
  - then the row is removed.
  - The log uses `aria-relevant="additions"`, so the removal is silent.

## Measured counts (baseline, commit 9f40d59)
16 hex and 41 `rgba(` literals in TSX; 157 `fontSize`; 47 `var(--fg)`; 14 JS hover hacks; 28 physical CSS properties.

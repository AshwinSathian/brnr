# BRNR Design System

Two clients share the brand. **Web (brnr-web)** is live and uses "Ash & Ember". The React
Native app (brnr-mobile, "Cinder") is **paused**: its sections below are kept for when it
resumes and are not maintained.

## Web (brnr-web): Ash & Ember

The source of truth is code: tokens in `brnr-web/src/index.css` (`:root`, light-dark pairs,
`prefers-contrast: more`, `forced-colors`), components and layout in `brnr-web/src/ui.css`.
`brnr-web/src/styles/contrast.test.ts` checks every text/surface pair; `scripts/web-tells.sh`
(in `npm run check:all`) keeps the tells below out of the source.

### Roles
- **Surfaces:** `--bg` (page, header), `--panel` (cards, dialogs, received bubbles, fields),
  `--panel2` (menus, nested blocks, neutral banners), `--panel-hover`.
- **Text:** `--text-primary` for every paragraph; `--text-muted` for one-line meta only. Text
  pairs meet 4.5:1 (most are above 5.5:1); no text relies on a 3:1 ratio.
- **Lines:** `--border` is decorative; `--border-control` outlines anything you can operate
  (3:1 against its surface, as a non-text control).
- **Meaning:** `--danger` always comes with an icon and a verb; `--success` only on
  "Verified by you".

### Type
Three variable faces, self-hosted from `@fontsource-variable/*` with Latin `@font-face` rules
in `index.css` (no CDN; CSP `font-src 'self'`). The display and body files are preloaded by
`fontPreload` in `vite.config.ts`.
- `--font-display`, Bricolage Grotesque: the wordmark, page titles (`.ended-title`), dialog
  titles and `.doc-h2`. Weight 700, tracking -0.03em at display sizes and -0.02em at 1.25rem,
  `text-wrap: balance`.
- `--font-sans`, Figtree: everything else, including form controls (`font: inherit`) and small
  `.section-label` headings. Body line-height 1.5; weights 400 and 600.
- `--font-mono`, JetBrains Mono: only chat codes and safety digits (`.mono`, 500, ligatures
  off). Changing times (message meta, the header chip, the retry countdown) use tabular figures.
- Not on these faces: the PWA icon SVGs (a rasterised "B" in a system face) and the
  Cloudflare fallback page (`infra/fallback-worker`), which loads no webfonts and names
  Figtree and Bricolage only ahead of system fallbacks.

### Accent allowlist
Ember (`--accent`) appears only on: the wordmark; one primary action per view; the enabled
send button; sent bubbles at steps 0–2; the live code in a waiting code card; the focus ring,
toggle-on track and `accent-color`; the pressed View once toggle. An e2e test
(`07-accessibility`) counts accent-painted elements per view (at most two, sent bubbles aside).

### Expiry as material
Sent bubbles move ember → ash as they age: with f = time left ÷ lifetime (a session chat's
lifetime is its 24 hours), f > .5 is step 0, ≤ .5 step 1, ≤ .25 step 2, ≤ .1 step 3
(`--bubble-mine` … `--bubble-mine-3`). The last bubble of each run, sent or received, also
carries the burn glyph for the run's first message (it burns first): a small timer of four
quarters that empties clockwise from twelve, one quarter per step, so the state never depends on
colour. Filled quarters are solid, empty ones a 1px outline; in forced colours it stays
CanvasText. It is not drawn as rising bars, which read as signal strength. Its words ("Burns at
7:25 AM", "Burns tomorrow at 7:25 AM", with the day as `endsAtLabel` says it) are screen-reader
text until step 3, when they show. One 60 s tick on the server's clock drives every bubble and
the header's flame chip: "Ends in …" (the chat's end) on 24-hour and session chats; on 1-hour
and 4-hour chats, where messages burn long before the chat ends, "Next burns in …" (or
"Messages burn after 1 hour" before any message), with the chat's end in its accessible name.

### Motion
`--motion-micro` 120 ms (colour, border, background), `--motion-panel` 200 ms enter /
120 ms exit, `--motion-burn` 600 ms: a message that leaves (expiry, view once, delete for
both, a chat that ran out of time) burns for 600 ms before it goes: an aria-hidden, text-free shape
of the bubble, so no plaintext lingers. A delete for both burns when it is held for Undo; Undo brings it
back. A wipe or leave ends the screen at once. The ghost keeps a bubble's radius and roughly its
height. Reduced motion keeps opacity only (120 ms).
No overshoot; spinners appear after 1 s; nothing on an idle chat page loops.

### Components (ui.css)
Button (primary / secondary / text / danger, 2.75rem minimum), native `<dialog>` with one
confirm for destructive actions and Cancel focused, Popover-API menus, a single toast status
region, Toggle (checkbox with role switch), RadioGroup (fieldset and legend), the chat
header, the code card, the message log (`role=log` over an `<ol>`), the composer.

### Tells kept out (scripts/web-tells.sh)
Gradient text, stripes, glows, `backdrop-filter`, uppercase transforms, `transition: all`,
typed arrows and UI emoji in JSX text, a middle dot as a separator, colours in TSX, and the
deleted components (AmbientBackground, OnboardingPage, useFocusTrap).

---

## Mobile (brnr-mobile): Cinder — paused

BRNR mobile is a React Native / Expo privacy-chat app. The visual language is "Cinder" — warm ember on deep charcoal, Plus Jakarta Sans typography, dark-first. (The web app moved to Bricolage Grotesque and Figtree in 2026-11; the paused app was not changed.) All tokens, components, and copy live under `brnr-mobile/src/`.

---

## 1. Colour Palette

### Dark Theme (primary — `matrixDarkTheme`)

| Token | Value | Role |
|---|---|---|
| `bg` | `#0D0B0A` | App background |
| `fg` | `#FF5C3A` | Ember accent — CTAs, brand, interactive highlights |
| `textPrimary` | `#F5EDE8` | Warm white — all body / label text |
| `muted` | `#7A6055` | Secondary UI chrome, de-emphasised text |
| `border` | `#2D201A` | Dividers, input outlines |
| `panel` | `#161210` | Surface layer 1 |
| `panel2` | `#1E1713` | Surface layer 2 (deeper) |
| `danger` | `#FF3B30` | Destructive actions, errors |
| `success` | `#30D158` | Confirmations, success states |
| `olive` | `#4A2A1E` | Secondary ambient / scanline layer |
| `overlay` | `rgba(0,0,0,0.68)` | Scrim / backdrop |

### Light Theme (`matrixLightTheme`)

| Token | Value | Role |
|---|---|---|
| `bg` | `#FAF5F2` | Warm off-white background |
| `fg` | `#C94021` | Deep ember accent |
| `textPrimary` | `#1E1410` | Dark warm body text |
| `muted` | `#8C6255` | Secondary chrome |
| `border` | `#E0C8BF` | Dividers |
| `panel` | `#F2EBE6` | Surface layer 1 |
| `panel2` | `#E8DDD8` | Surface layer 2 |
| `danger` | `#C0392B` | Destructive |
| `success` | `#1E7A3A` | Confirmations |
| `olive` | `#9E6B58` | Secondary accent |
| `overlay` | `rgba(20,10,6,0.12)` | Scrim |

### Colour rules
- `fg` (`#FF5C3A`) is **accent-only** — never use it for body text.
- `textPrimary` is the default text colour for body, label, and caption styles.
- `muted`: re-check against 4.5:1 for text before mobile resumes.
- Headings (`h1`–`h3`, `title`, `headline`) use `textPrimary` for legibility, not `fg`.

---

## 2. Semantic Tokens

Derived via `createSemanticTokens(colors)` in `styles/tokens.ts`. Always prefer these over raw palette values inside components.

| Token | Derivation | Use |
|---|---|---|
| `surface0` | `colors.bg` | Page / screen background |
| `surface1` | `colors.panel` | Cards, sheets |
| `surface2` | `colors.panel2` | Nested panels |
| `surfaceRaised` | `alpha(colors.panel, 0.92)` | Elevated overlays |
| `surfaceOverlay` | `alpha(colors.panel, 0.72)` | Scrim-adjacent layers |
| `surfaceAccent` | `alpha(colors.fg, 0.08)` | Tinted accent backgrounds |
| `dividerSubtle` | `alpha(colors.border, 0.5)` | Hairline dividers |
| `borderAccent` | `alpha(colors.fg, 0.35)` | Accent-coloured borders |
| `textMuted` | `colors.muted` | Placeholder, helper text |
| `textSecondary` | `alpha(colors.textPrimary, 0.78)` | Secondary / meta text |
| `dangerSubtle` | `alpha(colors.danger, 0.12)` | Danger background tints |
| `warningSubtle` | `alpha(colors.muted, 0.15)` | Warning background tints |
| `successSubtle` | `alpha(colors.success, 0.12)` | Success background tints |
| `bubbleSent` | `alpha(colors.fg, 0.18)` | Sent chat bubble fill |
| `bubbleSentBorder` | `alpha(colors.fg, 0.32)` | Sent chat bubble border |
| `shadowSoft` | Platform shadow | iOS soft shadow / Android elevation 2 |
| `shadowAccent` | Platform shadow | iOS elevated / Android elevation 6 |
| `glowSoft` | `alpha(colors.fg, 0.08)` | Ambient glow overlays |

---

## 3. Typography

All styles are factory functions in `styles/typography.ts` receiving `colors: MatrixColors`. Use via `T.variant(C)`.

| Variant | Size | Weight | Colour | Tracking | Use |
|---|---|---|---|---|---|
| `title` | 34 | extrabold | `textPrimary` | −0.5 | Hero / brand statements |
| `headline` | 22 | bold | `textPrimary` | −0.3 | Section headings |
| `h1` | 36 | bold | `textPrimary` | −0.5 | Page titles |
| `h2` | 28 | bold | `textPrimary` | −0.3 | Major section titles |
| `h3` | 20 | semibold | `textPrimary` | −0.2 | Subsection titles |
| `bodyLg` | 16 | regular | `textPrimary` | 0 | Large body copy |
| `body` | 14 | regular | `textPrimary` | 0 | Default body copy |
| `bodyStrong` | 14 | semibold | `textPrimary` | 0 | Emphasised body copy |
| `bodyMedium` | 14 | medium | `textPrimary` | 0 | Medium-weight body |
| `label` | 14 | medium | `textPrimary` | 0 | Form labels |
| `labelCaps` | 12 | semibold + uppercase | `textPrimary` | 0.5 | Uppercase labels |
| `button` | 15 | bold | white | 0.2 | Button text |
| `meta` | 12 | regular | `textSecondary` | 0 | Helper / meta text |
| `metaStrong` | 12 | semibold | `textSecondary` | 0 | Emphasised meta |
| `caption` | 12 | regular | `muted` | 0 | Captions, fine print |
| `mono` | 12 | semibold | `fg` | 1.5 | Code, IDs, keys |

**Font family:** Plus Jakarta Sans — `PlusJakartaSans_400Regular`, `_500Medium`, `_600SemiBold`, `_700Bold`, `_800ExtraBold`.

All sizes pass through `rf()` / `rlh()` for OS-level accessibility scaling.

---

## 4. Spacing

Defined in `styles/spacing.ts`. Fixed (`S`) and responsive (`SR`) variants.

| Token | Value | SR equivalent |
|---|---|---|
| `S1` | 4px | `SR.S1` |
| `S2` | 8px | `SR.S2` |
| `S3` | 12px | `SR.S3` |
| `S4` | 16px | `SR.S4` |
| `S5` | 24px | `SR.S5` |
| `S6` | 32px | `SR.S6` |
| `S7` | 40px | `SR.S7` |

Use `S` for padding / margin inside components. Use `SR` for layout-level spacing that adapts across device sizes.

---

## 5. Border Radius

Defined in `styles/theme.ts` as `R`.

| Token | Value | Use |
|---|---|---|
| `R.sm` | 12 | Small chips, tags |
| `R.md` | 16 | Cards, inputs |
| `R.lg` | 22 | Sheets, modals |
| `R.pill` | 999 | Pills, badges |

---

## 6. Responsive Scaling (`styles/scale.ts`)

Design baseline: **390 × 844px** (iPhone 12).

| Function | Purpose |
|---|---|
| `rs(n)` | Responsive spacing / icon sizing (clamps 0.9×–1.15×) |
| `rf(n)` | Responsive font size with OS accessibility support |
| `rlh(fontSize, lineHeight)` | Responsive line-height, maintains ratio |
| `getWindow()` | Current window dimensions with fallback |
| `clamp(min, val, max)` | Value clamp utility |

---

## 7. Icon Sizes & Touch Targets

Defined in `styles/icons.ts`.

| Token | Value |
|---|---|
| `IconSizes.sm` | 18px |
| `IconSizes.md` | 22px |
| `IconSizes.lg` | 26px |
| `ICON_TOUCH_TARGET` | min 44px (WCAG AAA) |
| `IconHitSlop.compact` | 8px |
| `IconHitSlop.comfortable` | 12px |

---

## 8. Motion

Defined in `styles/motion.ts`.

### Durations

| Token | Value | Use |
|---|---|---|
| `MotionDurations.instant` | 0ms | Reduce-motion mode |
| `MotionDurations.fast` | 120ms | Micro-feedback |
| `MotionDurations.standard` | 180ms | General UI |
| `MotionDurations.slow` | 260ms | Large panel exits |

### Spring Presets

| Name | Speed | Bounciness | Character | Use |
|---|---|---|---|---|
| `snappy` | 35 | 0 | Crisp, no overshoot | Toggles, segmented controls |
| `interactive` | 28 | 6 | Physically responsive | Button presses, copy flashes |
| `standard` | 22 | 4 | Balanced | General entering/leaving UI |
| `entrance` | 18 | 2 | Deliberate, almost no bounce | Screens, large panels |

**Rule:** Bounciness > 0 only on interactive feedback (buttons, success states). Structure / navigation / text — bounciness 0.

### Easing Curves

| Token | Bezier | Use |
|---|---|---|
| `MotionCurves.out` | `(0.22, 1, 0.36, 1)` | Elements entering the screen |
| `MotionCurves.inOut` | `(0.4, 0, 0.2, 1)` | Elements changing in place |

All animated components check `useReduceMotion()` and fall back to `MotionDurations.instant`.

---

## 9. Core UI Components

### `PressableScale`
Interactive button primitive. Wraps any pressable content with:
- Scale animation on press (default `0.97×`, spring: `interactive`)
- Optional soft glow (`glowSoft` token)
- Haptic feedback (`light` / `medium`)
- Optional sound effect (`tap`)
- Disabled state with configurable opacity
- Respects `useReduceMotion()`

```tsx
<PressableScale pressedScale={0.97} enableGlow haptic="light" onPress={...}>
  {children}
</PressableScale>
```

### `BottomSheet`
Draggable modal from the bottom. 91% screen height, spring entrance (`standard` preset), drag-to-dismiss (80px or vy > 0.5). PanResponder locks when ScrollView is not at top.

### `ScreenTransition`
Spatial navigation wrapper. Renders both entering and leaving screens during the transition.

| Type | Animation | Duration |
|---|---|---|
| `push` | Slide from right + scale backdrop | 300ms |
| `pop` | Slide out to right | 300ms |
| `fade` | Cross-fade | 200ms |
| `none` | Instant (a11y) | 0ms |

### `Toast`
Auto-dismiss notification (default 1800ms). Top or bottom position. Kinds: `info`, `success`, `warning`, `error`.

### `ConfirmSheet`
Two-button confirmation dialog. Danger mode for destructive actions. Uses `PressableScale` for buttons. Animated slide-up from 18px.

### `Banner`
Non-dismissible or dismissible inline notification. Kinds: `info`, `warn`, `error`.

### `StatusPill`
Connection status indicator. States: `connected` (success green dot), `connecting` (opacity pulse), `error` (danger red dot), `disconnected` (muted dot). Crossfades on state change.

### `ScanlineWipe`
Transition effect. Driven by an `Animated.Value` progress (0→1). 34px animated band + veil overlay.

### `AmbientBackground`
Single static faint ember radial glow (500×500, opacity 0.055, bottom-center). Displayed on Start and Onboarding screens only — not on chat screens.

---

## 10. Feedback Utilities

### Haptics (`utils/feedback.ts`)

| Method | Intensity | Use |
|---|---|---|
| `feedback.tap()` | Light | Generic buttons |
| `feedback.mediumTap()` | Medium | Prominent CTAs |
| `feedback.success()` | Notification | Confirmations |
| `feedback.warning()` | Notification | Warnings |
| `feedback.danger()` | Error | Destructive actions |
| `feedback.selection()` | Subtle | List selections |

### Sound Effects (`utils/sound.ts`)

| Key | Character | Use |
|---|---|---|
| `send` | Short tick | Message sent |
| `join` | Chime | Participant joined |
| `wipe` | Tick | Warning / wipe action |

---

## 11. Accessibility

All interactive components:
- Minimum 44px touch target (`ICON_TOUCH_TARGET`)
- `accessibilityLabel` + `accessibilityHint` from `styles/accessibility.ts` (`A11Y` object)
- Respect `useReduceMotion()` — all animations have an instant fallback

Contrast requirements (validated in `styles/contrast.ts`):
- `fg` on `bg`: ≥ 4.5:1
- `fg` on `panel`: ≥ 4.5:1
- `muted` on `bg`, `textSecondary` on `surfaceRaised`, `textMuted` on `surfaceOverlay`: re-check against
  4.5:1 for text before mobile resumes.

---

## 12. Microcopy (`styles/microcopy.ts`)

All user-facing strings live in `Copy` (imported from `microcopy.ts`). Categories:

`app` · `actions` · `status` · `onboarding` · `start` · `chat` · `settings` · `sheets` · `alerts` · `errors` · `offline` · `toasts` · `components`

**Voice:** Terse, active, mixed-case, no hedging. Example: "Connecting" not "Joining…"; "Session encrypted" not "Private chat is ready".

---

## 13. Theme Context

`theme/AppThemeContext.tsx` provides `useAppTheme()`:

```ts
const { colors, tokens, resolved, mode, setMode } = useAppTheme()
// mode: "system" | "light" | "dark"
// resolved: "light" | "dark"
```

All components consume colours via this hook — no hardcoded hex values inside components (except `"#FFFFFF"` for white button text).

---

## 14. Style Composition

`styles/compose.ts` exports `sx()` — a utility that filters falsy values from style arrays:

```ts
sx(styles.base, isActive && styles.active, disabled && styles.dim)
```

---

## 15. File Map

| Path | Exports |
|---|---|
| `styles/theme.ts` | `matrixDarkTheme`, `matrixLightTheme`, `fonts`, `R` |
| `styles/tokens.ts` | `SemanticTokens`, `createSemanticTokens()` |
| `styles/typography.ts` | `T` factory |
| `styles/spacing.ts` | `S`, `SR` |
| `styles/scale.ts` | `rs()`, `rf()`, `rlh()`, `getWindow()`, `clamp()` |
| `styles/icons.ts` | `IconSizes`, `ICON_TOUCH_TARGET`, `IconHitSlop` |
| `styles/motion.ts` | `MotionDurations`, `MotionSprings`, `MotionCurves` |
| `styles/contrast.ts` | `contrastRatio()`, `keyContrastPairs()` |
| `styles/compose.ts` | `sx()` |
| `styles/accessibility.ts` | `A11Y`, `buildMessageA11yLabel()`, `buildThemeModeA11yLabel()` |
| `styles/microcopy.ts` | `Copy` |
| `styles/index.ts` | Re-exports all of the above |
| `theme/AppThemeContext.tsx` | `AppThemeProvider`, `useAppTheme()` |
| `components/PressableScale.tsx` | Button primitive |
| `components/BottomSheet.tsx` | Draggable modal |
| `components/ScreenTransition.tsx` | Navigation transitions |
| `components/Toast.tsx` | Auto-dismiss toast |
| `components/ConfirmSheet.tsx` | Confirmation dialog |
| `components/Banner.tsx` | Inline banner |
| `components/StatusPill.tsx` | Connection status |
| `components/ScanlineWipe.tsx` | Transition effect |
| `components/ambient/AmbientBackground.tsx` | Static ember glow |
| `utils/feedback.ts` | `feedback` haptic API |
| `utils/sound.ts` | `sound` audio API |
| `hooks/useReduceMotion.ts` | `useReduceMotion()` |

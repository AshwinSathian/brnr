# BRNR Design System — Cinder

BRNR is a React Native / Expo privacy-chat app. The visual language is "Cinder" — warm ember on deep charcoal, Plus Jakarta Sans typography, dark-first. All tokens, components, and copy live under `brnr-mobile/src/`.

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
- `muted` provides ≥ 3:1 contrast on both surfaces.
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
- `muted` on `bg`: ≥ 3:1
- `textSecondary` on `surfaceRaised`: ≥ 3:1
- `textMuted` on `surfaceOverlay`: ≥ 3:1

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

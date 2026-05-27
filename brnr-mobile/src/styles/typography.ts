import type { TextStyle } from "react-native";
import { rf, rlh } from "./scale";
import { type MatrixColors, fonts } from "./theme";

type TextTokenFactory = (C: MatrixColors) => TextStyle;

export const T: Readonly<{
  // ── v2 additions ──────────────────────────────────────────────────────────
  displaySm: TextTokenFactory;
  bodySmall: TextTokenFactory;
  monoLg: TextTokenFactory;
  // ── Existing variants ─────────────────────────────────────────────────────
  title: TextTokenFactory;
  headline: TextTokenFactory;
  bodyLg: TextTokenFactory;
  bodyMedium: TextTokenFactory;
  caption: TextTokenFactory;
  mono: TextTokenFactory;
  h1: TextTokenFactory;
  h2: TextTokenFactory;
  h3: TextTokenFactory;
  body: TextTokenFactory;
  bodyStrong: TextTokenFactory;
  meta: TextTokenFactory;
  metaStrong: TextTokenFactory;
  label: TextTokenFactory;
  labelCaps: TextTokenFactory;
  button: TextTokenFactory;
}> = {
  // ── v2 additions ──────────────────────────────────────────────────────────

  // Largest display type — section heroes, empty state titles (40px ceiling).
  // maxFontSizeMultiplier must be applied at the call site via TMaxFontMultiplier.
  displaySm: (C) => ({
    color: C.text1,
    fontSize: rf(40),
    lineHeight: rlh(40, 44),
    letterSpacing: -0.8,
    fontFamily: fonts.extrabold,
    includeFontPadding: false,
  }),

  // Compact body — secondary detail rows, metadata below headlines.
  bodySmall: (C) => ({
    color: C.text1,
    fontSize: rf(13),
    lineHeight: rlh(13, 19),
    letterSpacing: 0,
    fontFamily: fonts.regular,
  }),

  // Wide-tracking identifier display — chat IDs, keys, codes.
  // Uses text2 (#C4A898) for 9.25:1 contrast on base; wider tracking for legibility.
  monoLg: (C) => ({
    color: C.text2,
    fontSize: rf(14),
    lineHeight: rlh(14, 20),
    letterSpacing: 1.2,
    fontFamily: fonts.semibold,
  }),

  // ── Existing variants (updated to use v2 color tokens) ───────────────────

  title: (C) => ({
    color: C.text1,
    fontSize: rf(34),
    lineHeight: rlh(34, 40),
    letterSpacing: -0.4,
    fontFamily: fonts.bold,
  }),
  headline: (C) => ({
    color: C.text1,
    fontSize: rf(22),
    lineHeight: rlh(22, 28),
    letterSpacing: -0.2,
    fontFamily: fonts.semibold,
  }),
  bodyLg: (C) => ({
    color: C.text1,
    fontSize: rf(16),
    lineHeight: rlh(16, 24),
    letterSpacing: 0,
    fontFamily: fonts.regular,
  }),
  bodyMedium: (C) => ({
    color: C.text1,
    fontSize: rf(14),
    lineHeight: rlh(14, 21),
    letterSpacing: 0,
    fontFamily: fonts.medium,
  }),
  caption: (C) => ({
    color: C.text3,
    fontSize: rf(12),
    lineHeight: rlh(12, 16),
    letterSpacing: 0.1,
    fontFamily: fonts.regular,
  }),
  // Compact identifier style — chat codes in inline text.
  // text2 replaces text3: text3 fails WCAG AA for rendered text (3.4:1 < 4.5:1).
  mono: (C) => ({
    color: C.text2,
    fontSize: rf(12),
    lineHeight: rlh(12, 16),
    letterSpacing: 0.8,
    fontFamily: fonts.semibold,
  }),
  h1: (C) => ({
    color: C.text1,
    fontSize: rf(28),
    letterSpacing: -0.5,
    lineHeight: rlh(28, 34),
    fontFamily: fonts.bold,
  }),
  h2: (C) => ({
    color: C.text1,
    fontSize: rf(22),
    letterSpacing: -0.3,
    lineHeight: rlh(22, 28),
    fontFamily: fonts.bold,
  }),
  h3: (C) => ({
    color: C.text1,
    fontSize: rf(18),
    letterSpacing: -0.2,
    lineHeight: rlh(18, 24),
    fontFamily: fonts.semibold,
  }),
  body: (C) => ({
    color: C.text1,
    fontSize: rf(14),
    lineHeight: rlh(14, 21),
    fontFamily: fonts.regular,
  }),
  bodyStrong: (C) => ({
    color: C.text1,
    fontSize: rf(14),
    lineHeight: rlh(14, 21),
    fontFamily: fonts.semibold,
  }),
  meta: (C) => ({
    color: C.text3,
    fontSize: rf(12),
    lineHeight: rlh(12, 16),
    letterSpacing: 0.1,
    fontFamily: fonts.regular,
  }),
  metaStrong: (C) => ({
    color: C.text3,
    fontSize: rf(12),
    lineHeight: rlh(12, 16),
    letterSpacing: 0.1,
    fontFamily: fonts.semibold,
  }),
  label: (C) => ({
    color: C.text1,
    fontSize: rf(14),
    lineHeight: rlh(14, 20),
    letterSpacing: 0,
    fontFamily: fonts.medium,
  }),
  labelCaps: (C) => ({
    color: C.text1,
    fontSize: rf(11),
    letterSpacing: 0.6,
    fontFamily: fonts.semibold,
    textTransform: "uppercase",
  }),
  // Heavier weight than before (bold → bolder label on primary CTAs).
  button: (C) => ({
    color: C.bg,
    fontSize: rf(15),
    lineHeight: rlh(15, 20),
    letterSpacing: 0.1,
    fontFamily: fonts.bold,
  }),
} as const;

// ── maxFontSizeMultiplier per variant ─────────────────────────────────────
// Apply as <Text maxFontSizeMultiplier={TMaxFontMultiplier.displaySm}> — it is
// a Text prop, not a TextStyle property and cannot be embedded in the factory.
// Capped variants: display types, mono, caps, button labels.
// Uncapped variants: all body/label/meta — respect user's accessibility setting.
export const TMaxFontMultiplier: Readonly<Partial<Record<keyof typeof T, number>>> = {
  displaySm: 1.2,
  title:     1.3,
  h1:        1.4,
  h2:        1.4,
  h3:        1.5,
  headline:  1.5,
  mono:      1.2,
  monoLg:    1.2,
  labelCaps: 1.3,
  button:    1.2,
} as const;

/**
 * Typography design units live here as source tokens.
 * Responsive variants are intentionally deferred to Epic R2 via `scale.ts`.
 * Usage rule for R2+: apply `rf()` to fontSize and `rlh()` using original ratios.
 * Keep these base values stable so responsive transforms are predictable.
 */
import type { TextStyle } from "react-native";
import { type MatrixColors, fonts } from "./theme";

type TextTokenFactory = (C: MatrixColors) => TextStyle;

export const T: Readonly<{
  title: TextTokenFactory;
  headline: TextTokenFactory;
  bodyLg: TextTokenFactory;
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
  title: (C) => ({
    color: C.fg,
    fontSize: 34,
    lineHeight: 40,
    letterSpacing: 0.2,
    fontFamily: fonts.bold,
  }),
  headline: (C) => ({
    color: C.fg,
    fontSize: 22,
    lineHeight: 28,
    letterSpacing: 0.2,
    fontFamily: fonts.semibold,
  }),
  bodyLg: (C) => ({
    color: C.fg,
    fontSize: 16,
    lineHeight: 24,
    letterSpacing: 0.1,
    fontFamily: fonts.regular,
  }),
  caption: (C) => ({
    color: C.muted,
    fontSize: 12,
    lineHeight: 16,
    letterSpacing: 0.2,
    fontFamily: fonts.regular,
  }),
  mono: (C) => ({
    color: C.fg,
    fontSize: 12,
    lineHeight: 16,
    letterSpacing: 0.4,
    fontFamily: fonts.semibold,
  }),
  h1: (C) => ({
    color: C.fg,
    fontSize: 36,
    letterSpacing: 1.2,
    lineHeight: 40,
    fontFamily: fonts.semibold,
  }),
  h2: (C) => ({
    color: C.fg,
    fontSize: 28,
    letterSpacing: 0.8,
    lineHeight: 34,
    fontFamily: fonts.bold,
  }),
  h3: (C) => ({
    color: C.fg,
    fontSize: 20,
    letterSpacing: 0.4,
    lineHeight: 26,
    fontFamily: fonts.semibold,
  }),
  body: (C) => ({
    color: C.fg,
    fontSize: 14,
    lineHeight: 21,
    fontFamily: fonts.regular,
  }),
  bodyStrong: (C) => ({
    color: C.fg,
    fontSize: 14,
    lineHeight: 21,
    fontFamily: fonts.semibold,
  }),
  meta: (C) => ({
    color: C.muted,
    fontSize: 12,
    lineHeight: 16,
    letterSpacing: 0.2,
    fontFamily: fonts.regular,
  }),
  metaStrong: (C) => ({
    color: C.muted,
    fontSize: 12,
    lineHeight: 16,
    letterSpacing: 0.2,
    fontFamily: fonts.semibold,
  }),
  label: (C) => ({
    color: C.fg,
    fontSize: 14,
    lineHeight: 20,
    letterSpacing: 0.2,
    fontFamily: fonts.regular,
  }),
  labelCaps: (C) => ({
    color: C.fg,
    fontSize: 12,
    letterSpacing: 0.4,
    fontFamily: fonts.semibold,
    textTransform: "uppercase",
  }),
  button: (C) => ({
    color: C.bg,
    fontSize: 15,
    lineHeight: 20,
    letterSpacing: 0.2,
    fontFamily: fonts.bold,
  }),
} as const;

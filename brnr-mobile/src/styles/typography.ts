import type { TextStyle } from "react-native";
import { rf, rlh } from "./scale";
import { type MatrixColors, fonts } from "./theme";

type TextTokenFactory = (C: MatrixColors) => TextStyle;

export const T: Readonly<{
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
  title: (C) => ({
    color: C.textPrimary,
    fontSize: rf(34),
    lineHeight: rlh(34, 40),
    letterSpacing: -0.4,
    fontFamily: fonts.bold,
  }),
  headline: (C) => ({
    color: C.textPrimary,
    fontSize: rf(22),
    lineHeight: rlh(22, 28),
    letterSpacing: -0.2,
    fontFamily: fonts.semibold,
  }),
  bodyLg: (C) => ({
    color: C.textPrimary,
    fontSize: rf(16),
    lineHeight: rlh(16, 24),
    letterSpacing: 0,
    fontFamily: fonts.regular,
  }),
  bodyMedium: (C) => ({
    color: C.textPrimary,
    fontSize: rf(14),
    lineHeight: rlh(14, 21),
    letterSpacing: 0,
    fontFamily: fonts.medium,
  }),
  caption: (C) => ({
    color: C.muted,
    fontSize: rf(12),
    lineHeight: rlh(12, 16),
    letterSpacing: 0.1,
    fontFamily: fonts.regular,
  }),
  mono: (C) => ({
    color: C.fg,
    fontSize: rf(12),
    lineHeight: rlh(12, 16),
    letterSpacing: 0.8,
    fontFamily: fonts.semibold,
  }),
  h1: (C) => ({
    color: C.textPrimary,
    fontSize: rf(28),
    letterSpacing: -0.5,
    lineHeight: rlh(28, 34),
    fontFamily: fonts.bold,
  }),
  h2: (C) => ({
    color: C.textPrimary,
    fontSize: rf(22),
    letterSpacing: -0.3,
    lineHeight: rlh(22, 28),
    fontFamily: fonts.bold,
  }),
  h3: (C) => ({
    color: C.textPrimary,
    fontSize: rf(18),
    letterSpacing: -0.2,
    lineHeight: rlh(18, 24),
    fontFamily: fonts.semibold,
  }),
  body: (C) => ({
    color: C.textPrimary,
    fontSize: rf(14),
    lineHeight: rlh(14, 21),
    fontFamily: fonts.regular,
  }),
  bodyStrong: (C) => ({
    color: C.textPrimary,
    fontSize: rf(14),
    lineHeight: rlh(14, 21),
    fontFamily: fonts.semibold,
  }),
  meta: (C) => ({
    color: C.muted,
    fontSize: rf(12),
    lineHeight: rlh(12, 16),
    letterSpacing: 0.1,
    fontFamily: fonts.regular,
  }),
  metaStrong: (C) => ({
    color: C.muted,
    fontSize: rf(12),
    lineHeight: rlh(12, 16),
    letterSpacing: 0.1,
    fontFamily: fonts.semibold,
  }),
  label: (C) => ({
    color: C.textPrimary,
    fontSize: rf(14),
    lineHeight: rlh(14, 20),
    letterSpacing: 0,
    fontFamily: fonts.medium,
  }),
  labelCaps: (C) => ({
    color: C.textPrimary,
    fontSize: rf(11),
    letterSpacing: 0.6,
    fontFamily: fonts.semibold,
    textTransform: "uppercase",
  }),
  button: (C) => ({
    color: C.bg,
    fontSize: rf(15),
    lineHeight: rlh(15, 20),
    letterSpacing: 0.1,
    fontFamily: fonts.semibold,
  }),
} as const;

import type { TextStyle } from "react-native";
import { type MatrixColors, fonts } from "./theme";

type TextTokenFactory = (C: MatrixColors) => TextStyle;

export const T: Readonly<{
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
  h1: (C) => ({
    color: C.fg,
    fontSize: 36,
    letterSpacing: 1.2,
    fontFamily: fonts.semibold,
  }),
  h2: (C) => ({
    color: C.fg,
    fontSize: 28,
    letterSpacing: 0.8,
    fontFamily: fonts.bold,
  }),
  h3: (C) => ({
    color: C.fg,
    fontSize: 20,
    letterSpacing: 0.4,
    fontFamily: fonts.semibold,
  }),
  body: (C) => ({
    color: C.fg,
    fontSize: 13,
    lineHeight: 18,
    fontFamily: fonts.regular,
  }),
  bodyStrong: (C) => ({
    color: C.fg,
    fontSize: 13,
    lineHeight: 18,
    fontFamily: fonts.semibold,
  }),
  meta: (C) => ({
    color: C.muted,
    fontSize: 12,
    letterSpacing: 0.2,
    fontFamily: fonts.regular,
  }),
  metaStrong: (C) => ({
    color: C.muted,
    fontSize: 12,
    letterSpacing: 0.2,
    fontFamily: fonts.semibold,
  }),
  label: (C) => ({
    color: C.fg,
    fontSize: 13,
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
    fontSize: 14,
    letterSpacing: 0.4,
    fontFamily: fonts.bold,
    textTransform: "uppercase",
  }),
} as const;

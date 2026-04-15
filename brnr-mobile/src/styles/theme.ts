export const theme = {
  colors: {
    bg: "#0B0E14",
    card: "#141824",
    primary: "#5B8CFF",
    accent: "#9AE6B4",
    danger: "#FF5C5C",
    text: "#E6EAF2",
    muted: "#8A90A6",
    border: "#1F2433",
  },
  spacing: {
    xs: 6,
    sm: 10,
    md: 16,
    lg: 24,
  },
  radius: {
    sm: 10,
    md: 14,
    lg: 18,
  },
} as const;

export type MatrixColors = Readonly<{
  bg: string;
  fg: string;          // accent only: brand wordmark, CTAs, interactive elements, status accents
  textPrimary: string; // body/label text — distinct from the lime accent
  muted: string;
  border: string;
  panel: string;
  panel2: string;
  danger: string;
  success: string;
  olive: string;
  overlay: string;
}>;

// BRNR default dark "Matrix" theme.
export const matrixDarkTheme = {
  colors: {
    bg: "#050805",          // near-black with the faintest green tint — removes "void" flatness
    fg: "#B6FF00",          // lime accent: brand, CTAs, interactive only
    textPrimary: "#DFFFD0", // phosphor white: body/label text, feels emitted not painted
    muted: "#6B9B52",       // lifted from #527A35 — more legible at small sizes
    border: "#1E4A18",
    panel: "#0D1809",       // tightened from #0E1C0B
    panel2: "#0A1407",      // tightened from #0A1508
    danger: "#FF3B30",
    success: "#6BE675",
    olive: "#3A5220",
    overlay: "rgba(0, 0, 0, 0.72)",
  },
  spacing: {
    xs: 6,
    sm: 10,
    md: 16,
    lg: 24,
  },
  radius: {
    sm: 10,
    md: 12,
    lg: 16,
    pill: 999,
  },
} as const;

// BRNR light mode: daylight-readable while preserving the green identity.
export const matrixLightTheme = {
  colors: {
    bg: "#F2F6ED",
    fg: "#3D8A1E",          // accent green for light mode (CTAs, brand, interactive)
    textPrimary: "#1A2C14", // dark green body text
    muted: "#4D6641",
    border: "#A8C39A",
    panel: "#E8F0E2",
    panel2: "#DEE9D8",
    danger: "#B42318",
    success: "#257A2D",
    olive: "#7B956D",
    overlay: "rgba(11, 23, 8, 0.12)",
  },
  spacing: matrixDarkTheme.spacing,
  radius: matrixDarkTheme.radius,
} as const;

export const matrixTheme = matrixDarkTheme;
export const R = matrixDarkTheme.radius;

export const fonts = {
  regular: "Inter_400Regular",
  semibold: "Inter_600SemiBold",
  bold: "Inter_700Bold",
  extrabold: "Inter_800ExtraBold",
} as const;

export { createSemanticTokens, type SemanticTokens } from "./tokens";

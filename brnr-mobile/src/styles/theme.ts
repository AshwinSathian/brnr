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
  fg: string;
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
    bg: "#000000",
    fg: "#B6FF00",
    muted: "#6F8F3C",
    border: "#1A3D16",
    panel: "#080E08",
    panel2: "#060A06",
    danger: "#FF3B30",
    success: "#6BE675",
    olive: "#3E4F22",
    overlay: "rgba(0, 0, 0, 0.58)",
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

// BRNR light mode: daylight-readable while preserving black/green identity.
export const matrixLightTheme = {
  colors: {
    bg: "#F2F6ED",
    fg: "#183210",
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
  regular: "OpenSans_400Regular",
  semibold: "OpenSans_600SemiBold",
  bold: "OpenSans_700Bold",
  extrabold: "OpenSans_800ExtraBold",
} as const;

export { createSemanticTokens, type SemanticTokens } from "./tokens";

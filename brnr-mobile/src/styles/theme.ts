export type MatrixColors = Readonly<{
  bg: string;
  fg: string;          // accent only: brand wordmark, CTAs, interactive elements
  textPrimary: string; // body/label text
  muted: string;
  border: string;
  panel: string;
  panel2: string;
  danger: string;
  success: string;
  olive: string;       // warm secondary surface accent
  overlay: string;
}>;

// BRNR "Cinder" dark theme — warm charcoal + ember orange.
export const matrixDarkTheme = {
  colors: {
    bg: "#0D0B0A",          // warm near-black — charcoal, not blue-black
    fg: "#FF5C3A",          // ember orange: brand, CTAs, interactive only
    textPrimary: "#F5EDE8", // warm off-white: body/label text
    muted: "#7A6055",       // warm mid-grey: placeholders, secondary chrome
    border: "#2D201A",      // warm dark border
    panel: "#161210",       // surface layer 1
    panel2: "#1E1713",      // surface layer 2
    danger: "#FF3B30",      // system red — clearly distinct from ember accent
    success: "#30D158",     // system green
    olive: "#4A2A1E",       // warm secondary accent: ambient, scanline, offline
    overlay: "rgba(0, 0, 0, 0.68)",
  },
  spacing: {
    xs: 6,
    sm: 10,
    md: 16,
    lg: 24,
  },
  radius: {
    sm: 12,
    md: 16,
    lg: 22,
    pill: 999,
  },
} as const;

// BRNR "Cinder" light theme — warm white + deep ember.
export const matrixLightTheme = {
  colors: {
    bg: "#FBF6F3",          // warm white
    fg: "#D13A22",          // deeper ember for light-mode contrast
    textPrimary: "#1A1210", // near-black with warmth
    muted: "#8A7068",       // warm mid-tone
    border: "#DDD0C8",
    panel: "#F2EBE7",
    panel2: "#EAE0DA",
    danger: "#D92B20",
    success: "#1A8A35",
    olive: "#C4A898",       // warm light secondary
    overlay: "rgba(20, 10, 8, 0.12)",
  },
  spacing: matrixDarkTheme.spacing,
  radius: matrixDarkTheme.radius,
} as const;

export const matrixTheme = matrixDarkTheme;
export const R = matrixDarkTheme.radius;

export const fonts = {
  regular: "PlusJakartaSans_400Regular",
  medium: "PlusJakartaSans_500Medium",
  semibold: "PlusJakartaSans_600SemiBold",
  bold: "PlusJakartaSans_700Bold",
  extrabold: "PlusJakartaSans_800ExtraBold",
} as const;

export { createSemanticTokens, type SemanticTokens } from "./tokens";

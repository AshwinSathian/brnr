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
  olive: string;
}>;

// BRNR default dark "Matrix" theme.
export const matrixDarkTheme = {
  colors: {
    bg: "#000000",
    fg: "#B6FF00",
    muted: "#5B7A2B",
    border: "#173A14",
    panel: "#070B07",
    panel2: "#050805",
    danger: "#FF3B30",
    olive: "#3E4F22",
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
    bg: "#F5F9F2",
    fg: "#16300F",
    muted: "#58704C",
    border: "#B9D2B0",
    panel: "#EAF4E6",
    panel2: "#E2EDE0",
    danger: "#B42318",
    olive: "#8DA889",
  },
  spacing: matrixDarkTheme.spacing,
  radius: matrixDarkTheme.radius,
} as const;

export const matrixTheme = matrixDarkTheme;

export const fonts = {
  regular: "OpenSans_400Regular",
  semibold: "OpenSans_600SemiBold",
  bold: "OpenSans_700Bold",
  extrabold: "OpenSans_800ExtraBold",
} as const;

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

// BRNR "Matrix" theme (used by chat surfaces)
export const matrixTheme = {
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

export const fonts = {
  regular: "OpenSans_400Regular",
  semibold: "OpenSans_600SemiBold",
  bold: "OpenSans_700Bold",
  extrabold: "OpenSans_800ExtraBold",
} as const;

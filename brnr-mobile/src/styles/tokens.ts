import { Platform, type ViewStyle } from "react-native";
import type { MatrixColors } from "./theme";

type SemanticShadowSoft = Readonly<Pick<
  ViewStyle,
  "shadowColor" | "shadowOpacity" | "shadowRadius" | "shadowOffset" | "elevation"
>>;

export type SemanticTokens = Readonly<{
  surface0: string;
  surface1: string;
  surface2: string;
  surfaceRaised: string;
  surfaceOverlay: string;
  surfaceAccent: string;
  dividerSubtle: string;
  borderAccent: string;
  textMuted: string;
  textSecondary: string;
  dangerSubtle: string;
  warningSubtle: string;
  successSubtle: string;
  bubbleSent: string;
  bubbleSentBorder: string;
  shadowSoft: SemanticShadowSoft;
  shadowAccent: SemanticShadowSoft;
  glowSoft: string;
}>;

type RGB = Readonly<{ r: number; g: number; b: number }>;

function clamp01(value: number): number {
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

function parseHexColor(color: string): RGB | null {
  const hex = color.trim();
  if (!hex.startsWith("#")) return null;
  const raw = hex.slice(1);
  if (raw.length === 3) {
    return {
      r: Number.parseInt(raw[0] + raw[0], 16),
      g: Number.parseInt(raw[1] + raw[1], 16),
      b: Number.parseInt(raw[2] + raw[2], 16),
    };
  }
  if (raw.length === 6) {
    return {
      r: Number.parseInt(raw.slice(0, 2), 16),
      g: Number.parseInt(raw.slice(2, 4), 16),
      b: Number.parseInt(raw.slice(4, 6), 16),
    };
  }
  return null;
}

function alpha(color: string, opacity: number): string {
  const rgb = parseHexColor(color);
  const a = clamp01(opacity);
  if (!rgb) return color;
  return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${a})`;
}

export function createSemanticTokens(C: MatrixColors): SemanticTokens {
  const shadowSoft = (Platform.select<SemanticShadowSoft>({
    ios: {
      shadowColor: "#000000",
      shadowOpacity: 0.18,
      shadowRadius: 10,
      shadowOffset: { width: 0, height: 4 },
    },
    android: {
      shadowColor: "#000000",
      elevation: 2,
    },
    default: {},
  }) ?? {}) as SemanticShadowSoft;

  const shadowAccent = (Platform.select<SemanticShadowSoft>({
    ios: {
      shadowColor: C.fg,
      shadowOpacity: 0.20,
      shadowRadius: 12,
      shadowOffset: { width: 0, height: 4 },
    },
    android: {
      shadowColor: C.fg,
      elevation: 4,
    },
    default: {},
  }) ?? {}) as SemanticShadowSoft;

  return {
    surface0: C.bg,
    surface1: C.panel,
    surface2: C.panel2,
    surfaceRaised: alpha(C.panel, 0.97),
    surfaceOverlay: alpha(C.panel2, 0.95),
    surfaceAccent: alpha(C.fg, 0.10),
    dividerSubtle: alpha(C.border, 0.8),
    borderAccent: alpha(C.fg, 0.35),
    textMuted: C.muted,
    textSecondary: alpha(C.textPrimary, 0.72),
    dangerSubtle: alpha(C.danger, 0.14),
    warningSubtle: alpha(C.muted, 0.15),
    successSubtle: alpha(C.success, 0.14),
    bubbleSent: alpha(C.fg, 0.18),
    bubbleSentBorder: alpha(C.fg, 0.32),
    shadowSoft,
    shadowAccent,
    glowSoft: alpha(C.fg, 0.14),
  };
}

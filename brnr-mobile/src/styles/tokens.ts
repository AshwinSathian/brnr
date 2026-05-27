import { Platform, type ViewStyle } from "react-native";
import type { MatrixColors } from "./theme";

type SemanticShadowSoft = Readonly<Pick<
  ViewStyle,
  "shadowColor" | "shadowOpacity" | "shadowRadius" | "shadowOffset" | "elevation"
>>;

export type SemanticTokens = Readonly<{
  // ── Surfaces (backward-compat, preserved) ────────────────────────────────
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

  // ── Glass fills — pair with expo-blur BlurView as the background ─────────
  // iOS: BlurView tint = glassHeader/glassSurface. Android: solid fallback.
  // Never apply to more than 2 BlurView instances simultaneously.
  glassHeader: string;   // frosted header / nav bar fill
  glassSurface: string;  // GlassCard interior fill

  // ── Gradient color pairs — pass directly to LinearGradient.colors ────────
  gradientEmber: readonly [string, string];  // ember → emberDeep (CTAs, accents)
  gradientSent: readonly [string, string];   // sent bubble start → end

  // ── Security palette — E2EE / lock indicators ONLY ───────────────────────
  securitySurface: string;  // indigoSubtle background fill
  securityBorder: string;   // indigoBorder outline

  // ── Bubble tokens (updated to use canonical v2 names) ────────────────────
  bubbleReceivedBg: string;
  bubbleReceivedBorder: string;
  bubbleTextColor: string;

  // ── Ambient warmth ────────────────────────────────────────────────────────
  ambientGlow: string;  // very faint ember warmth for full-bleed fills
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
      shadowColor: C.ember,
      shadowOpacity: 0.22,
      shadowRadius: 14,
      shadowOffset: { width: 0, height: 5 },
    },
    android: {
      shadowColor: C.ember,
      elevation: 4,
    },
    default: {},
  }) ?? {}) as SemanticShadowSoft;

  return {
    // Backward-compat surface tokens
    surface0:       C.bg,
    surface1:       C.surface1,
    surface2:       C.surface2,
    surfaceRaised:  alpha(C.surface1, 0.97),
    surfaceOverlay: alpha(C.surface2, 0.95),
    surfaceAccent:  alpha(C.ember, 0.10),
    dividerSubtle:  alpha(C.border1, 0.80),
    borderAccent:   alpha(C.ember, 0.35),
    textMuted:      C.text3,
    textSecondary:  alpha(C.text1, 0.72),
    dangerSubtle:   alpha(C.danger, 0.14),
    warningSubtle:  alpha(C.warning, 0.14),
    successSubtle:  alpha(C.success, 0.14),
    bubbleSent:     alpha(C.ember, 0.18),
    bubbleSentBorder: alpha(C.ember, 0.32),
    shadowSoft,
    shadowAccent,
    glowSoft: alpha(C.ember, 0.14),

    // Glass fills
    glassHeader:  alpha(C.surface2, 0.88),
    glassSurface: alpha(C.surface1, 0.72),

    // Gradient pairs
    gradientEmber: [C.ember, C.emberDeep] as const,
    gradientSent:  [C.bubbleSentGradStart, C.bubbleSentGradEnd] as const,

    // Security
    securitySurface: C.indigoSubtle,
    securityBorder:  C.indigoBorder,

    // Bubbles
    bubbleReceivedBg:     C.bubbleReceivedBg,
    bubbleReceivedBorder: C.bubbleReceivedBorder,
    bubbleTextColor:      C.bubbleTextColor,

    // Ambient
    ambientGlow: C.ambientGlow,
  };
}

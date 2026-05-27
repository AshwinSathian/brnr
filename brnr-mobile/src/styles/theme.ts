// ─── Ember Glass design system v2 ─────────────────────────────────────────
// All backward-compatible names preserved (fg, textPrimary, muted, border,
// panel, panel2) so existing components compile without change. New names
// (ember, text1–4, surface1–3, border0–2, indigo, etc.) are preferred in any
// new or updated code.

export type MatrixColors = Readonly<{
  // ── Backgrounds / surfaces ──────────────────────────────────────────────
  void: string;      // deepest — message list, full-bleed screens
  bg: string;        // base — standard screen background
  surface1: string;  // cards, inputs  (compat alias: panel)
  surface2: string;  // elevated cards (compat alias: panel2)
  surface3: string;  // modals, sheet interiors, tooltips

  // ── Borders (4 levels) ─────────────────────────────────────────────────
  border0: string;   // hairline dividers inside cards
  border1: string;   // card outlines (compat alias: border)
  border2: string;   // focused / hover borders

  // ── Ember accent ────────────────────────────────────────────────────────
  ember: string;      // brand, CTAs, primary interactive  (compat alias: fg)
  emberMid: string;   // hover / lighter pressed
  emberDeep: string;  // gradient endpoint, active states

  // ── Security indigo — E2EE / lock / encryption ONLY ────────────────────
  // Never mix with ember in the same component.
  indigo: string;
  indigoSubtle: string;
  indigoBorder: string;

  // ── Text hierarchy ──────────────────────────────────────────────────────
  text1: string;   // headings, body, buttons           (compat alias: textPrimary)
  text2: string;   // secondary labels, mono/monoLg     (~9.25:1 on bg)
  text3: string;   // decorative chrome — non-text ONLY (compat alias: muted)
  text4: string;   // barely-there texture

  // ── Backward-compat aliases (always equal the new tokens above) ─────────
  fg: string;          // = ember
  textPrimary: string; // = text1
  muted: string;       // = text3
  border: string;      // = border1
  panel: string;       // = surface1
  panel2: string;      // = surface2

  // ── Semantic colors ─────────────────────────────────────────────────────
  danger: string;
  success: string;
  warning: string;
  olive: string;
  overlay: string;
  ambientGlow: string; // very faint ember warmth for background fills

  // ── Chat bubble ─────────────────────────────────────────────────────────
  bubbleSentGradStart: string;
  bubbleSentGradEnd: string;
  bubbleTextColor: string;     // text on sent gradient bubble (text1 value)
  bubbleReceivedBg: string;
  bubbleReceivedBorder: string;
}>;

// ─── Dark theme (primary) ──────────────────────────────────────────────────

const _darkEmber = "#FF5C3A";
const _darkText1 = "#F5EDE8";
const _darkText3 = "#7A6055";
const _darkSurface1 = "#131110";
const _darkSurface2 = "#1B1815";
const _darkBorder1 = "#2D201A";
const _darkEmberDeep = "#D94020";

export const matrixDarkTheme = {
  colors: {
    // Surfaces
    void:     "#060504",
    bg:       "#0D0B0A",
    surface1: _darkSurface1,
    surface2: _darkSurface2,
    surface3: "#242018",

    // Borders
    border0: "#1E1915",
    border1: _darkBorder1,
    border2: "#3D2C22",

    // Ember
    ember:     _darkEmber,
    emberMid:  "#FF7855",
    emberDeep: _darkEmberDeep,

    // Security indigo
    indigo:       "#4040CC",
    indigoSubtle: "rgba(64,64,204,0.14)",
    indigoBorder: "rgba(64,64,204,0.35)",

    // Text hierarchy
    text1: _darkText1,
    text2: "#C4A898",
    text3: _darkText3,
    text4: "#3D2820",

    // Backward-compat aliases
    fg:          _darkEmber,
    textPrimary: _darkText1,
    muted:       _darkText3,
    border:      _darkBorder1,
    panel:       _darkSurface1,
    panel2:      _darkSurface2,

    // Semantic
    danger:     "#FF3B30",
    success:    "#34C759",
    warning:    "#FF9F0A",
    olive:      "#4A2A1E",
    overlay:    "rgba(0, 0, 0, 0.68)",
    ambientGlow: "rgba(255, 92, 58, 0.07)",

    // Bubble
    bubbleSentGradStart:  _darkEmber,
    bubbleSentGradEnd:    _darkEmberDeep,
    bubbleTextColor:      _darkText1,
    bubbleReceivedBg:     _darkSurface2,
    bubbleReceivedBorder: _darkBorder1,
  },
  spacing: {
    xs: 6,
    sm: 10,
    md: 16,
    lg: 24,
  },
  radius: {
    xs:   8,
    sm:   12,
    md:   16,
    lg:   22,
    xl:   28,
    pill: 999,
  },
} as const;

// ─── Light theme ──────────────────────────────────────────────────────────

const _lightEmber = "#D13A22";
const _lightText1 = "#1A1210";
const _lightText3 = "#8A7068";
const _lightSurface1 = "#F2EBE6";
const _lightSurface2 = "#EAE0D8";
const _lightBorder1 = "#DDD0C8";
const _lightEmberDeep = "#A82410";

export const matrixLightTheme = {
  colors: {
    // Surfaces
    void:     "#F5ECE6",
    bg:       "#FBF6F3",
    surface1: _lightSurface1,
    surface2: _lightSurface2,
    surface3: "#E0D3C8",

    // Borders
    border0: "#E8DDD8",
    border1: _lightBorder1,
    border2: "#C8B8AF",

    // Ember
    ember:     _lightEmber,
    emberMid:  "#C02E18",
    emberDeep: _lightEmberDeep,

    // Security indigo
    indigo:       "#3030AA",
    indigoSubtle: "rgba(48,48,170,0.12)",
    indigoBorder: "rgba(48,48,170,0.30)",

    // Text hierarchy
    text1: _lightText1,
    text2: "#5A3E35",
    text3: _lightText3,
    text4: "#C4A898",

    // Backward-compat aliases
    fg:          _lightEmber,
    textPrimary: _lightText1,
    muted:       _lightText3,
    border:      _lightBorder1,
    panel:       _lightSurface1,
    panel2:      _lightSurface2,

    // Semantic
    danger:     "#D92B20",
    success:    "#1A8A35",
    warning:    "#C07000",
    olive:      "#C4A898",
    overlay:    "rgba(20, 10, 8, 0.12)",
    ambientGlow: "rgba(209, 58, 34, 0.06)",

    // Bubble
    bubbleSentGradStart:  _lightEmber,
    bubbleSentGradEnd:    _lightEmberDeep,
    bubbleTextColor:      "#FFFFFF",
    bubbleReceivedBg:     _lightSurface1,
    bubbleReceivedBorder: _lightBorder1,
  },
  spacing: matrixDarkTheme.spacing,
  radius:  matrixDarkTheme.radius,
} as const;

export const matrixTheme = matrixDarkTheme;

// Convenience shorthand for border-radius — imported directly by screens/components.
export const R = matrixDarkTheme.radius;

export const fonts = {
  regular:   "PlusJakartaSans_400Regular",
  medium:    "PlusJakartaSans_500Medium",
  semibold:  "PlusJakartaSans_600SemiBold",
  bold:      "PlusJakartaSans_700Bold",
  extrabold: "PlusJakartaSans_800ExtraBold",
} as const;

export { createSemanticTokens, type SemanticTokens } from "./tokens";

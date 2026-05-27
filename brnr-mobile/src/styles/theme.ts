// ─── Electric Violet design system ─────────────────────────────────────────
// Cool deep-dark base with electric violet/purple accent — cool-toned like top
// messaging apps (Telegram, Signal, Discord), but distinctly BRNR.
//
// All backward-compatible names preserved (fg, textPrimary, muted, border,
// panel, panel2, ember*) so existing components compile without change. The
// ember* aliases now point to the violet palette — no rename required.

export type MatrixColors = Readonly<{
  // ── Backgrounds / surfaces ──────────────────────────────────────────────
  void: string;      // deepest — message list, full-bleed screens
  bg: string;        // base — standard screen background
  surface1: string;  // cards, inputs  (compat alias: panel)
  surface2: string;  // elevated cards (compat alias: panel2)
  surface3: string;  // modals, sheet interiors, tooltips

  // ── Borders (3 levels) ─────────────────────────────────────────────────
  border0: string;   // hairline dividers inside cards
  border1: string;   // card outlines (compat alias: border)
  border2: string;   // focused / hover borders

  // ── Violet accent ────────────────────────────────────────────────────────
  // ember* kept as backward-compat aliases — they now map to violet*.
  ember: string;      // brand, CTAs, primary interactive  (compat alias: fg)
  emberMid: string;   // lighter violet — glow, hover
  emberDeep: string;  // gradient endpoint, active states

  // ── Security emerald — E2EE / lock / encryption ONLY ───────────────────
  // Emerald contrasts violet cleanly: green reads universally as "secure".
  // Never mix with ember/violet in the same component.
  indigo: string;
  indigoSubtle: string;
  indigoBorder: string;

  // ── Text hierarchy ──────────────────────────────────────────────────────
  text1: string;   // headings, body, buttons           (compat alias: textPrimary)
  text2: string;   // secondary labels, mono/monoLg
  text3: string;   // decorative chrome — non-text ONLY (compat alias: muted)
  text4: string;   // barely-there texture / placeholder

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
  ambientGlow: string; // very faint violet warmth for background fills

  // ── Chat bubble ─────────────────────────────────────────────────────────
  bubbleSentGradStart: string;
  bubbleSentGradEnd: string;
  bubbleTextColor: string;     // text on sent gradient bubble — white on violet
  bubbleReceivedBg: string;
  bubbleReceivedBorder: string;
}>;

// ─── Dark theme (primary) ──────────────────────────────────────────────────

const _darkViolet    = "#8B5CF6";
const _darkVioletDeep = "#6D28D9";
const _darkText1     = "#F5F0FF";
const _darkText3     = "#7C6A9A";
const _darkSurface1  = "#12101C";
const _darkSurface2  = "#1A1628";
const _darkBorder1   = "#2A2242";

export const matrixDarkTheme = {
  colors: {
    // Surfaces — deep cool void → raised card
    void:     "#080611",
    bg:       "#0A0812",
    surface1: _darkSurface1,
    surface2: _darkSurface2,
    surface3: "#241F38",

    // Borders
    border0: "#130F20",
    border1: _darkBorder1,
    border2: "#3D3462",

    // Violet accent (backward-compat: ember = violet)
    ember:     _darkViolet,
    emberMid:  "#A78BFA",   // lighter violet — hover / glow
    emberDeep: _darkVioletDeep,

    // Security emerald — E2EE states
    indigo:       "#10B981",
    indigoSubtle: "rgba(16,185,129,0.13)",
    indigoBorder: "rgba(16,185,129,0.32)",

    // Text hierarchy (violet-tinted whites)
    text1: _darkText1,
    text2: "#C4B5FD",   // lavender — secondary labels, mono
    text3: _darkText3,  // muted violet — non-text only
    text4: "#3D2F60",   // deep violet — placeholder / texture

    // Backward-compat aliases
    fg:          _darkViolet,
    textPrimary: _darkText1,
    muted:       _darkText3,
    border:      _darkBorder1,
    panel:       _darkSurface1,
    panel2:      _darkSurface2,

    // Semantic
    danger:     "#F87171",
    success:    "#34D399",
    warning:    "#FBBF24",
    olive:      "#3D2F60",
    overlay:    "rgba(0, 0, 0, 0.72)",
    ambientGlow: "rgba(139, 92, 246, 0.07)",

    // Bubble — violet gradient sent, surface2 received
    bubbleSentGradStart:  _darkViolet,
    bubbleSentGradEnd:    _darkVioletDeep,
    bubbleTextColor:      "#FFFFFF",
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

const _lightViolet    = "#6D28D9";
const _lightVioletDeep = "#4C1D95";
const _lightText1    = "#1A0F2E";
const _lightText3    = "#7C6A9A";
const _lightSurface1 = "#EDE7FF";
const _lightSurface2 = "#E3D9FF";
const _lightBorder1  = "#C9BBEE";

export const matrixLightTheme = {
  colors: {
    // Surfaces — soft lavender whites
    void:     "#EDE7FF",
    bg:       "#FAF8FF",
    surface1: _lightSurface1,
    surface2: _lightSurface2,
    surface3: "#D8CCFF",

    // Borders
    border0: "#E8E0FF",
    border1: _lightBorder1,
    border2: "#A899DD",

    // Violet (darker for light-bg contrast)
    ember:     _lightViolet,
    emberMid:  "#5B21B6",
    emberDeep: _lightVioletDeep,

    // Security emerald — light mode
    indigo:       "#059669",
    indigoSubtle: "rgba(5,150,105,0.12)",
    indigoBorder: "rgba(5,150,105,0.30)",

    // Text hierarchy
    text1: _lightText1,
    text2: "#4A2D8A",   // dark violet — secondary
    text3: _lightText3, // muted violet — non-text only
    text4: "#C4B5FD",   // light lavender — placeholder / texture

    // Backward-compat aliases
    fg:          _lightViolet,
    textPrimary: _lightText1,
    muted:       _lightText3,
    border:      _lightBorder1,
    panel:       _lightSurface1,
    panel2:      _lightSurface2,

    // Semantic
    danger:     "#DC2626",
    success:    "#059669",
    warning:    "#D97706",
    olive:      "#7C6A9A",
    overlay:    "rgba(10, 5, 20, 0.12)",
    ambientGlow: "rgba(109, 40, 217, 0.06)",

    // Bubble
    bubbleSentGradStart:  _lightViolet,
    bubbleSentGradEnd:    _lightVioletDeep,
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

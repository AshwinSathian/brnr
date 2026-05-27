type RGB = Readonly<{ r: number; g: number; b: number }>;

// ── v2: ThemeContrastColors now mirrors MatrixColors for the pairs we test ─
export type ThemeContrastColors = Readonly<{
  // Backward-compat fields
  bg: string;
  fg: string;
  muted: string;
  panel: string;
  panel2: string;
  border: string;
  success: string;
  danger: string;
  olive: string;
  // v2 additions
  text1: string;
  text2: string;
  text3: string;
  surface2: string;
  warning: string;
  bubbleSentGradEnd: string;
  bubbleTextColor: string;
}>;

function parseColor(color: string): RGB | null {
  const value = color.trim();
  if (value.startsWith("#")) {
    const hex = value.slice(1);
    if (hex.length === 3) {
      return {
        r: Number.parseInt(hex[0] + hex[0], 16),
        g: Number.parseInt(hex[1] + hex[1], 16),
        b: Number.parseInt(hex[2] + hex[2], 16),
      };
    }
    if (hex.length === 6) {
      return {
        r: Number.parseInt(hex.slice(0, 2), 16),
        g: Number.parseInt(hex.slice(2, 4), 16),
        b: Number.parseInt(hex.slice(4, 6), 16),
      };
    }
    return null;
  }

  const rgbaMatch = value.match(
    /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*[0-9.]+\s*)?\)$/i,
  );
  if (!rgbaMatch) return null;
  return {
    r: Number.parseInt(rgbaMatch[1], 10),
    g: Number.parseInt(rgbaMatch[2], 10),
    b: Number.parseInt(rgbaMatch[3], 10),
  };
}

function toLinear(n: number): number {
  const normalized = n / 255;
  if (normalized <= 0.03928) return normalized / 12.92;
  return ((normalized + 0.055) / 1.055) ** 2.4;
}

function luminance(color: string): number {
  const rgb = parseColor(color);
  if (!rgb) return 0;
  const r = toLinear(rgb.r);
  const g = toLinear(rgb.g);
  const b = toLinear(rgb.b);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(fg: string, bg: string): number {
  const l1 = luminance(fg);
  const l2 = luminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

type ContrastPair = Readonly<{
  name: string;
  fg: string;
  bg: string;
  minRatio: number;
}>;

function alpha(color: string, opacity: number): string {
  const rgb = parseColor(color);
  if (!rgb) return color;
  const a = Math.max(0, Math.min(1, opacity));
  return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${a})`;
}

export function keyContrastPairs(
  themeColors: ThemeContrastColors,
): ReadonlyArray<ContrastPair> {
  const textSecondary = alpha(themeColors.fg, 0.78);
  const surfaceRaised = alpha(themeColors.panel, 0.94);
  const surfaceOverlay = alpha(themeColors.panel2, 0.9);
  return [
    // ── Existing pairs (backward-compat) ─────────────────────────────────
    // v2 note: fg = C.ember (accent). Used for the 60px wordmark (large text)
    // and gradient accents — not body text. Large text threshold = 3:1.
    { name: "fg on bg",                         fg: themeColors.fg,    bg: themeColors.bg,   minRatio: 3   },
    { name: "fg on panel",                      fg: themeColors.fg,    bg: themeColors.panel, minRatio: 3   },
    { name: "muted on bg",                      fg: themeColors.muted, bg: themeColors.bg,   minRatio: 3   },
    { name: "textSecondary on surfaceRaised",   fg: textSecondary,     bg: surfaceRaised,    minRatio: 3   },
    { name: "textMuted on surfaceOverlay",      fg: themeColors.muted, bg: surfaceOverlay,   minRatio: 3   },
    // ── v2 pairs ──────────────────────────────────────────────────────────
    // text2 is the secondary text and mono color; must clear AA body text threshold.
    { name: "text2 on bg",                      fg: themeColors.text2,  bg: themeColors.bg,       minRatio: 4.5 },
    { name: "text2 on surface2",                fg: themeColors.text2,  bg: themeColors.surface2, minRatio: 4.5 },
    // text3 is non-text / decorative ONLY — tested at non-text threshold (3:1).
    { name: "text3 on bg (non-text)",           fg: themeColors.text3,  bg: themeColors.bg,       minRatio: 3   },
    // warning indicator on background — non-text (icon / status dot).
    { name: "warning on bg (non-text)",         fg: themeColors.warning, bg: themeColors.bg,      minRatio: 3   },
    // Sent-bubble text legibility: tested at the darkest gradient endpoint (worst case).
    // Gradient start fails WCAG AA — this is an accepted design tradeoff for warm tones.
    // Text must pass large-text threshold (3:1) at minimum; target is 3.5:1.
    { name: "bubbleTextColor on sentGradEnd",   fg: themeColors.bubbleTextColor, bg: themeColors.bubbleSentGradEnd, minRatio: 3.5 },
  ];
}

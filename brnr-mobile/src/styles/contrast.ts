type RGB = Readonly<{ r: number; g: number; b: number }>;
export type ThemeContrastColors = Readonly<{
  bg: string;
  fg: string;
  muted: string;
  panel: string;
  panel2: string;
  border: string;
  success: string;
  danger: string;
  olive: string;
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
    { name: "fg on bg", fg: themeColors.fg, bg: themeColors.bg, minRatio: 4.5 },
    { name: "fg on panel", fg: themeColors.fg, bg: themeColors.panel, minRatio: 4.5 },
    { name: "muted on bg", fg: themeColors.muted, bg: themeColors.bg, minRatio: 3 },
    {
      name: "textSecondary on surfaceRaised",
      fg: textSecondary,
      bg: surfaceRaised,
      minRatio: 3,
    },
    {
      name: "textMuted on surfaceOverlay",
      fg: themeColors.muted,
      bg: surfaceOverlay,
      minRatio: 3,
    },
  ];
}

import { Dimensions, PixelRatio } from "react-native";

/**
 * Design baseline for responsive scaling.
 * Width is used for current scaling math; height is kept for future expansion.
 */
export const DESIGN_WIDTH = 390;
export const DESIGN_HEIGHT = 844;

export function clamp(min: number, value: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export function getWindow(): { width: number; height: number } {
  const { width, height } = Dimensions.get("window");
  return {
    width: width > 0 ? width : DESIGN_WIDTH,
    height: height > 0 ? height : DESIGN_HEIGHT,
  };
}

/**
 * Responsive size for spacing, radii, icon sizes, and other non-text dimensions.
 * Keep clamp ranges conservative so layouts stay visually stable across devices.
 */
export function rs(size: number, opts?: { min?: number; max?: number }): number {
  const { width } = getWindow();
  const scaled = size * (width / DESIGN_WIDTH);
  const min = opts?.min ?? size * 0.9;
  const max = opts?.max ?? size * 1.15;
  return PixelRatio.roundToNearestPixel(clamp(min, scaled, max));
}

/**
 * Responsive font size with OS accessibility support enabled by default.
 * Use this for all font sizes so user font scale settings are respected.
 */
export function rf(
  fontSize: number,
  opts?: { min?: number; max?: number; respectFontScale?: boolean },
): number {
  const base = rs(fontSize, { min: fontSize * 0.9, max: fontSize * 1.15 });
  const withFontScale =
    opts?.respectFontScale === false ? base : base * PixelRatio.getFontScale();
  const min = opts?.min ?? fontSize * 0.9;
  const max = opts?.max ?? fontSize * 1.25;
  return PixelRatio.roundToNearestPixel(clamp(min, withFontScale, max));
}

/**
 * Responsive line-height derived from an original font-size/line-height ratio.
 * Use this alongside rf() so text rhythm stays proportional after scaling.
 */
export function rlh(
  fontSize: number,
  lineHeight: number,
  opts?: { min?: number; max?: number },
): number {
  const ratio = lineHeight / fontSize;
  const scaledFont = rf(fontSize, { respectFontScale: true });
  const target = scaledFont * ratio;
  const min = opts?.min ?? target * 0.9;
  const max = opts?.max ?? target * 1.1;
  return PixelRatio.roundToNearestPixel(clamp(min, target, max));
}

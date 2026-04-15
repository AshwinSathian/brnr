import { Easing } from "react-native";

export const MotionDurations = {
  instant: 0,
  fast: 120,
  standard: 180,
  slow: 260,
} as const;

/**
 * Spring presets — four distinct characters.
 *
 * snappy      precision controls: toggles, segmented controls
 * interactive button presses, copy flashes, icon taps — feels physically responsive
 * standard    general UI elements entering/leaving a scene
 * entrance    screens and large panels — deliberate, no bounce
 *
 * Rule: bounciness > 0 only on interactive feedback (buttons, success states).
 *       Structural navigation and text transitions: bounciness 0.
 */
export const MotionSprings = {
  snappy: {
    speed: 35,
    bounciness: 0,
  },
  interactive: {
    speed: 28,
    bounciness: 6,
  },
  standard: {
    speed: 22,
    bounciness: 4,
  },
  entrance: {
    speed: 18,
    bounciness: 2,
  },
} as const;

export const MotionCurves = {
  out: Easing.bezier(0.22, 1, 0.36, 1),
  inOut: Easing.bezier(0.4, 0, 0.2, 1),
} as const;

export function getDuration(base: number, reduceMotion: boolean): number {
  return reduceMotion ? MotionDurations.instant : base;
}


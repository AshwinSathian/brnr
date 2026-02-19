import { Easing } from "react-native";

export const MotionDurations = {
  instant: 0,
  fast: 120,
  standard: 180,
  slow: 260,
} as const;

export const MotionSprings = {
  light: {
    speed: 30,
    bounciness: 0,
  },
  standard: {
    speed: 24,
    bounciness: 0,
  },
} as const;

export const MotionCurves = {
  out: Easing.bezier(0.22, 1, 0.36, 1),
  inOut: Easing.bezier(0.4, 0, 0.2, 1),
} as const;

export function getDuration(base: number, reduceMotion: boolean): number {
  return reduceMotion ? MotionDurations.instant : base;
}


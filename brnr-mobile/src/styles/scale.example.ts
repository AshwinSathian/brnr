import { rf, rlh, rs } from "./scale";

// Dev-only smoke values for quick sanity checks. Do not import in app runtime code.
export const scaleSmoke = {
  spacing16: rs(16),
  font14: rf(14),
  line14_21: rlh(14, 21),
} as const;

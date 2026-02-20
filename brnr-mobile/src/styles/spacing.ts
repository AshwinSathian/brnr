/**
 * Spacing design units live here as source tokens.
 * Responsive variants are intentionally deferred to Epic R2 via `scale.ts`.
 * Usage rule for R2+: apply `rs()` where responsive spacing/radius/icon sizing is needed.
 * Keep these base values unchanged so scaling remains consistent and debuggable.
 */
import { rs } from "./scale";

export const S = {
  S1: 4,
  S2: 8,
  S3: 12,
  S4: 16,
  S5: 24,
  S6: 32,
  S7: 40,
} as const;

// Use SR.* for responsive spacing; S.* remains design units for legacy callers.
export const SR = {
  S1: rs(S.S1),
  S2: rs(S.S2),
  S3: rs(S.S3),
  S4: rs(S.S4),
  S5: rs(S.S5),
  S6: rs(S.S6),
  S7: rs(S.S7),
} as const;

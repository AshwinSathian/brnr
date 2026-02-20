/**
 * Spacing design units live here as source tokens.
 * Responsive variants are intentionally deferred to Epic R2 via `scale.ts`.
 * Usage rule for R2+: apply `rs()` where responsive spacing/radius/icon sizing is needed.
 * Keep these base values unchanged so scaling remains consistent and debuggable.
 */
export const S = {
  S1: 4,
  S2: 8,
  S3: 12,
  S4: 16,
  S5: 24,
  S6: 32,
  S7: 40,
} as const;

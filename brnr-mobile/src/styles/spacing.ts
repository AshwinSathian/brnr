import { rs } from "./scale";

export const S = {
  S0: 2,   // hairline gap, micro nudge (separator insets, icon-to-label fine-tuning)
  S1: 4,
  S2: 8,
  S3: 12,
  S4: 16,
  S5: 24,
  S6: 32,
  S7: 40,
  S8: 56,  // tall touch targets, large icon rows, prominent section spacing
  S9: 72,  // hero clearance, header inset on large screens
} as const;

// Use SR.* for responsive spacing; S.* remains design units for legacy callers.
export const SR = {
  S0: rs(S.S0),
  S1: rs(S.S1),
  S2: rs(S.S2),
  S3: rs(S.S3),
  S4: rs(S.S4),
  S5: rs(S.S5),
  S6: rs(S.S6),
  S7: rs(S.S7),
  S8: rs(S.S8),
  S9: rs(S.S9),
} as const;

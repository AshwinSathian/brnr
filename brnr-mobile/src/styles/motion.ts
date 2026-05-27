import { Easing } from "react-native";

// ── Durations ──────────────────────────────────────────────────────────────
// Seven levels: instant → deliberate.
// Pair spring presets with structural spring animations.
// Use durations + MotionCurves for exits, fades, and timing-based transitions.
export const MotionDurations = {
  instant:    0,    // reduceMotion fallback
  micro:      80,   // state changes — toggles, chip taps, badge flips
  fast:       130,  // icon swaps, inline feedback flashes
  moderate:   200,  // expand/collapse, short slides
  standard:   220,  // default — most screen-level transitions
  slow:       300,  // hero entrances, FAB pops
  deliberate: 400,  // onboarding sequences, celebration reveals
} as const;

// ── Spring presets ─────────────────────────────────────────────────────────
// Rebound parameters (speed / bounciness) for Animated.spring.
//
// Zero-bounce rule: structural navigation + text = bounciness 0.
//                   Feedback + celebration can bounce, but only where it adds meaning.
//
// Usage guide:
//   snap / snappy      → zero-overshoot precision (toggles, segmented controls)
//   pop / interactive  → light physical feedback (icon taps, button presses)
//   confirm            → per-send send-button pulse — restrained, telegraphic
//   celebrate          → matchmaking success ONLY — high energy, never structural
//   standard / entrance → general scene entrances, element reveals
//   sheet              → bottom-sheet slide-in — no bounce by design
//   float              → slow ambient drift (background particles, breathing ring)
export const MotionSprings = {
  snap:        { speed: 42, bounciness:  0 },
  snappy:      { speed: 35, bounciness:  0 },
  pop:         { speed: 26, bounciness: 22 },  // Telegram-loud: sticker-like bubble pop
  interactive: { speed: 30, bounciness: 15 },  // strong physical press feedback
  confirm:     { speed: 24, bounciness: 16 },  // send-button pulse — deliberate overshoot
  celebrate:   { speed: 14, bounciness: 26 },  // matchmaking success — max energy
  standard:    { speed: 22, bounciness: 10 },
  entrance:    { speed: 18, bounciness: 16 },  // scene entrances with visible snap
  sheet:       { speed: 16, bounciness:  0 },
  float:       { speed:  8, bounciness:  0 },
} as const;

// ── Easing curves ──────────────────────────────────────────────────────────
// For Animated.timing — exits, fades, and non-spring timing-based transitions.
//
//   out        → enters fast, settles smoothly — default for entrances
//   accelerate → slow start, fast exit — dismissals, element leaving screen
//   inOut      → symmetrical — crossfades, opacity changes with no strong direction
//   emphasized → large hero transitions (Material You inspired)
//   decelerate → content reveal with strong initial velocity, slow final settle
export const MotionCurves = {
  out:        Easing.bezier(0.22, 1.00, 0.36, 1.00),
  accelerate: Easing.bezier(0.40, 0.00, 1.00, 1.00),
  inOut:      Easing.bezier(0.40, 0.00, 0.20, 1.00),
  emphasized: Easing.bezier(0.20, 0.00, 0.00, 1.00),
  decelerate: Easing.bezier(0.00, 0.00, 0.20, 1.00),
} as const;

export function getDuration(base: number, reduceMotion: boolean): number {
  return reduceMotion ? MotionDurations.instant : base;
}

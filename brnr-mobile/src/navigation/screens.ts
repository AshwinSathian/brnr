/**
 * BRNR Mobile intentionally does NOT use react-native-screens.
 * Past startup failures ("Suspender" / native-screens issues) make it a hard no.
 *
 * This file exists so any legacy/leftover callers can still import a function
 * without pulling in the native module.
 */

// Keep the API shape simple and harmless.
export function enableScreens(): void {
  // no-op by design
}

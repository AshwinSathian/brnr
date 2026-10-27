/** How long a view-once message shows before the recipient's BRNR deletes it (D13). */
export const VIEW_ONCE_MS = 2_000;

/**
 * The view-once timer starts only when the text is decrypted, at least half the bubble is
 * on screen, and the page is visible (S-N7).
 */
export function viewOnceCanStart(s: { plaintext: string | null; visibleRatio: number; hidden: boolean }): boolean {
  return s.plaintext !== null && s.visibleRatio >= 0.5 && !s.hidden;
}

/** How long a revealed view-once message shows before the recipient's BRNR deletes it (D13). */
export const VIEW_ONCE_MS = 2_000;

/**
 * View once rides inside the encrypted text (C3), like a reaction, so the server can't strip it
 * and make the message permanent. The envelope's flag still goes too: the server burns by it.
 */
const VIEW_ONCE_PREFIX = '{"_brnrViewOnce":';

/** The plaintext a view-once message is encrypted as. */
export const viewOnceBody = (text: string): string => JSON.stringify({ _brnrViewOnce: text });

/** A decrypted plaintext as shown: the text, and whether its sender marked it view once. */
export function readViewOnce(plaintext: string): { text: string; viewOnce: boolean } {
  if (plaintext.startsWith(VIEW_ONCE_PREFIX)) {
    try {
      const text = (JSON.parse(plaintext) as { _brnrViewOnce?: unknown })._brnrViewOnce;
      if (typeof text === "string") return { text, viewOnce: true };
    } catch {
      // typed text that only looks like one
    }
  }
  return { text: plaintext, viewOnce: false };
}

/** Inline of contracts/parseBrnrMediaBody — avoids CJS re-export rollup issue. */
export type MediaPayload = {
  _brnrMedia: {
    id: string;
    keyB64: string;
    nonceB64: string;
    mime: string;
  };
};

const SENTINEL = "_brnrMedia";

export function parseMediaBody(plaintext: string): MediaPayload | null {
  if (!plaintext.startsWith('{"_brnrMedia":')) return null;
  try {
    const parsed = JSON.parse(plaintext) as unknown;
    if (parsed !== null && typeof parsed === "object" && SENTINEL in parsed) {
      return parsed as MediaPayload;
    }
  } catch {
    // not a media body
  }
  return null;
}

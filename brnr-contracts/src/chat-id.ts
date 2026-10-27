export type ChatId = string;

export const CHAT_ID_LENGTH = 12;
/** Crockford base32, lowercase: 0-9 a-z without i, l, o, u. 12 chars = 60 bits (D4). */
export const CHAT_ID_ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz";
export const CHAT_ID_REGEX = /^[0-9a-hjkmnp-tv-z]{12}$/;

export function isValidChatId(v: string): v is ChatId {
  return CHAT_ID_REGEX.test(v);
}

/**
 * What a person typed or pasted, as a chat code, or null. Accepts a whole share link
 * (takes what follows `#`), any case, and spaces, `-` or `·` between groups. Reads o as 0
 * and i or l as 1, the way Crockford base32 does. `u` is never valid.
 */
export function normalizeChatCode(input: string): ChatId | null {
  const hash = input.lastIndexOf("#");
  const s = (hash >= 0 ? input.slice(hash + 1) : input)
    .toLowerCase()
    .replace(/[\s\-·]/g, "")
    .replace(/o/g, "0")
    .replace(/[il]/g, "1");
  return CHAT_ID_REGEX.test(s) ? s : null;
}

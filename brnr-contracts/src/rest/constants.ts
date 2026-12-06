/** A seat secret: 32 random bytes, base64url without padding (D1). */
export const SEAT_SECRET_REGEX = /^[A-Za-z0-9_-]{43}$/;
/** SHA-256 hex of the seat secret's UTF-8 text. */
export const SEAT_SECRET_HASH_REGEX = /^[a-f0-9]{64}$/;
/** An X25519 public key: canonical base64url of 32 bytes (the last char leaves 2 spare bits zero). */
export const BOX_PK_REGEX = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;

export const REPORT_CATEGORIES = [
  "SPAM",
  "THREATENING",
  "INAPPROPRIATE",
  "OTHER",
] as const;

export type ReportCategory = (typeof REPORT_CATEGORIES)[number];

/** A report carries at most 20 messages. */
export const REPORT_MAX_MESSAGES = 20 as const;
export const REPORT_NOTE_MAX_LEN = 500 as const;

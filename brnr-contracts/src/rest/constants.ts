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

/** A sealed report is kept only up to 64 KiB of base64url (Reports decision). */
export const REPORT_MAX_SEALED_CHARS = 64 * 1024;
/**
 * The most UTF-8 bytes of report JSON that still seal within REPORT_MAX_SEALED_CHARS: sealing adds
 * 61 bytes (version, ephemeral key, IV, tag), then base64url makes 3 bytes 4 characters.
 */
export const REPORT_MAX_PAYLOAD_BYTES = Math.floor((REPORT_MAX_SEALED_CHARS * 3) / 4) - 61;

/**
 * The UTF-8 bytes of the JSON the server seals for this report, at its largest: every item
 * unverified from an unknown seat. Same keys in the same order as brnr-worker's report(), so the
 * server can refuse an oversized report before the chat is charged, and the client can trim one
 * to fit first (adversarial review W4).
 */
export function reportPayloadBytes(r: {
  code: string;
  category: string;
  items: ReadonlyArray<{ envelopeId: string; plaintext: string }>;
  note?: string;
}): number {
  const json = JSON.stringify({
    code: r.code,
    reportedAt: "0000-00-00T00:00:00.000Z",
    category: r.category,
    items: r.items.map((i) => ({ envelopeId: i.envelopeId, plaintext: i.plaintext, verified: false, senderSeat: "unknown" })),
    ...(r.note ? { note: r.note } : {}),
  });
  return new TextEncoder().encode(json).byteLength;
}

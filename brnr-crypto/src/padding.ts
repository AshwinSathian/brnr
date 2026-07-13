/**
 * Real metadata-minimizing padding: pads UTF-8 plaintext bytes up to its
 * length-bucket upper bound (see MESSAGE_LEN_BUCKET_UPPER_BOUNDS) with a
 * 4-byte big-endian exact-length prefix, before the padded buffer is
 * encrypted. Two plaintexts in the same bucket produce identical-length
 * ciphertext, so ciphertext size no longer correlates 1:1 with exact
 * plaintext length within a bucket.
 */
import { getLenBucket, type MessageLenBucket } from "@brnr/contracts";
import { bytesToUtf8, utf8ToBytes } from "./codec";

const LENGTH_PREFIX_BYTES = 4;

export class PaddingError extends Error {}

/**
 * Byte length is what actually gets padded/encrypted — using it (rather than
 * JS string .length / UTF-16 code units) keeps the padded size, the wire
 * `plaintextLenBucket` metadata, and the real ciphertext length all
 * consistent for non-ASCII text (multi-byte UTF-8 chars, emoji).
 */
export function plaintextByteLenBucket(plaintext: string): MessageLenBucket {
  return getLenBucket(utf8ToBytes(plaintext).length);
}

/**
 * Pads `plaintext`'s UTF-8 bytes up to its length-bucket upper bound (or, in
 * the rare case actual content exceeds every defined bucket, up to the exact
 * content length — never truncates real content) and prefixes the real byte
 * length so unpadPlaintext can recover exactly the original bytes.
 */
export function padPlaintext(plaintext: string): Uint8Array {
  const contentBytes = utf8ToBytes(plaintext);
  const bucket = Math.max(getLenBucket(contentBytes.length), contentBytes.length);

  const padded = new Uint8Array(LENGTH_PREFIX_BYTES + bucket);
  padded[0] = (contentBytes.length >>> 24) & 0xff;
  padded[1] = (contentBytes.length >>> 16) & 0xff;
  padded[2] = (contentBytes.length >>> 8) & 0xff;
  padded[3] = contentBytes.length & 0xff;
  padded.set(contentBytes, LENGTH_PREFIX_BYTES);
  // Remaining padded[4 + contentBytes.length ..] is left zero-filled
  // (Uint8Array's default), which is fine — it is never read on unpad.
  return padded;
}

/** Inverse of padPlaintext. Throws PaddingError on a malformed/truncated buffer. */
export function unpadPlaintext(padded: Uint8Array): string {
  if (padded.length < LENGTH_PREFIX_BYTES) {
    throw new PaddingError("Padded buffer too short for length prefix");
  }
  const len =
    ((padded[0] << 24) | (padded[1] << 16) | (padded[2] << 8) | padded[3]) >>> 0;
  if (LENGTH_PREFIX_BYTES + len > padded.length) {
    throw new PaddingError("Encoded length exceeds padded buffer size");
  }
  return bytesToUtf8(padded.subarray(LENGTH_PREFIX_BYTES, LENGTH_PREFIX_BYTES + len));
}

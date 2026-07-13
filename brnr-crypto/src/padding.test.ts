import { describe, expect, it } from "vitest";
import { MESSAGE_LEN_BUCKET_UPPER_BOUNDS } from "@brnr/contracts";
import { PaddingError, padPlaintext, plaintextByteLenBucket, unpadPlaintext } from "./padding";

describe("padPlaintext / unpadPlaintext", () => {
  it("round-trips arbitrary plaintext exactly", () => {
    for (const text of ["", "a", "hello world", "🔥🔥🔥 emoji test 你好", "x".repeat(500)]) {
      const padded = padPlaintext(text);
      expect(unpadPlaintext(padded)).toBe(text);
    }
  });

  it("produces identical ciphertext-relevant padded length for plaintexts sharing a bucket", () => {
    // 20 plaintexts spanning every bucket boundary (just under, at, and just
    // over — grouped by which bucket they land in via UTF-8 byte length).
    const samples: string[] = [];
    for (const bound of MESSAGE_LEN_BUCKET_UPPER_BOUNDS) {
      samples.push("a".repeat(Math.max(0, bound - 1)));
      samples.push("a".repeat(bound));
    }

    const byBucket = new Map<number, number[]>();
    for (const text of samples) {
      const bucket = plaintextByteLenBucket(text);
      const paddedLen = padPlaintext(text).length;
      const lens = byBucket.get(bucket) ?? [];
      lens.push(paddedLen);
      byBucket.set(bucket, lens);
    }

    for (const [, lens] of byBucket) {
      const [first, ...rest] = lens;
      for (const len of rest) {
        expect(len).toBe(first);
      }
    }
  });

  it("padded length is always prefix (4 bytes) + bucket upper bound", () => {
    const text = "hello";
    const padded = padPlaintext(text);
    const bucket = plaintextByteLenBucket(text);
    expect(padded.length).toBe(4 + bucket);
  });

  it("never truncates content even if somehow larger than the largest bucket", () => {
    const huge = "z".repeat(9000);
    const padded = padPlaintext(huge);
    expect(unpadPlaintext(padded)).toBe(huge);
  });

  it("rejects a buffer too short to hold the length prefix", () => {
    expect(() => unpadPlaintext(new Uint8Array([1, 2, 3]))).toThrow(PaddingError);
  });

  it("rejects a buffer whose encoded length exceeds its own size", () => {
    const bogus = new Uint8Array(8);
    bogus[3] = 100; // claims 100 bytes of content in an 8-byte buffer
    expect(() => unpadPlaintext(bogus)).toThrow(PaddingError);
  });
});

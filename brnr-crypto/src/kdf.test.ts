import { describe, expect, it } from "vitest";
import { hkdfSha256 } from "./kdf";

function hex(hexStr: string): Uint8Array {
  const clean = hexStr.replace(/\s+/g, "");
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.substr(i * 2, 2), 16);
  }
  return out;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * RFC 5869 (HKDF) Appendix A test vectors for HKDF-SHA256 — the three
 * published SHA-256 test cases (Basic, longer inputs, zero-length
 * salt/info). These are well-known published constants; see
 * https://www.rfc-editor.org/rfc/rfc5869#appendix-A.
 */
describe("hkdfSha256 — RFC 5869 test vectors", () => {
  it("Test Case 1: basic (L=42)", () => {
    const ikm = hex("0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b");
    const salt = hex("000102030405060708090a0b0c");
    const info = hex("f0f1f2f3f4f5f6f7f8f9");
    const okm = hkdfSha256({ ikm, salt, info, length: 42 });
    expect(toHex(okm)).toBe(
      "3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5b" +
        "f34007208d5b887185865",
    );
  });

  it("Test Case 2: longer inputs/info (L=82)", () => {
    const ikm = hex(
      "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f" +
        "202122232425262728292a2b2c2d2e2f303132333435363738393a3b3c3d3e3f" +
        "404142434445464748494a4b4c4d4e4f",
    );
    const salt = hex(
      "606162636465666768696a6b6c6d6e6f707172737475767778797a7b7c7d7e7f" +
        "808182838485868788898a8b8c8d8e8f909192939495969798999a9b9c9d9e9f" +
        "a0a1a2a3a4a5a6a7a8a9aaabacadaeaf",
    );
    const info = hex(
      "b0b1b2b3b4b5b6b7b8b9babbbcbdbebfc0c1c2c3c4c5c6c7c8c9cacbcccdcecfd" +
        "0d1d2d3d4d5d6d7d8d9dadbdcdddedfe0e1e2e3e4e5e6e7e8e9eaebecedeeeff0" +
        "f1f2f3f4f5f6f7f8f9fafbfcfdfeff",
    );
    const okm = hkdfSha256({ ikm, salt, info, length: 82 });
    expect(toHex(okm)).toBe(
      "b11e398dc80327a1c8e7f78c596a49344f012eda2d4efad8a050cc4c19afa97" +
        "c59045a99cac7827271cb41c65e590e09da3275600c2f09b8367793a9aca3db7" +
        "1cc30c58179ec3e87c14c01d5c1f3434f1d87",
    );
  });

  it("Test Case 3: zero-length salt/info (L=42)", () => {
    const ikm = hex("0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b");
    const okm = hkdfSha256({ ikm, length: 42 });
    expect(toHex(okm)).toBe(
      "8da4e775a563c18f715f802a063c5a31b8a11f5c5ee1879ec3454e5f3c738d2" +
        "d9d201395faa4b61a96c8",
    );
  });
});

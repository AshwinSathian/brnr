/**
 * Seals a report to the reviewer's X25519 public key (Reports decision): ECIES with X25519,
 * HKDF-SHA-256 and AES-256-GCM, all WebCrypto. The private key never touches Cloudflare;
 * scripts/review-reports.mjs opens the result. Format, base64url-encoded:
 *   0x01 ‖ ephemeral public key (32) ‖ IV (12) ‖ ciphertext and tag
 * The AES key is HKDF(ikm = X25519(ephemeral, reviewer), salt = epk ‖ reviewer key,
 * info = "brnr-report-seal v1"); the additional data is 0x01 ‖ epk.
 */
const VERSION = 1;
const INFO = new TextEncoder().encode("brnr-report-seal v1");
const KEY_REGEX = /^[A-Za-z0-9_-]{43}$/;

function fromB64u(text: string): Uint8Array {
  const b64 = text.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4)), (c) => c.charCodeAt(0));
}

function toB64u(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** True when `key` is a raw X25519 public key in base64url, as keygen prints it. */
export function isSealKey(key: string | undefined): key is string {
  return typeof key === "string" && KEY_REGEX.test(key);
}

/** `plaintext` sealed to `publicKey` (base64url, 32 bytes). */
export async function seal(publicKey: string, plaintext: string): Promise<string> {
  const reviewerRaw = fromB64u(publicKey);
  const reviewer = await crypto.subtle.importKey("raw", reviewerRaw, { name: "X25519" }, false, []);
  const eph = (await crypto.subtle.generateKey({ name: "X25519" }, true, ["deriveBits"])) as CryptoKeyPair;
  const epk = new Uint8Array((await crypto.subtle.exportKey("raw", eph.publicKey)) as ArrayBuffer);
  // workers-types names this member `$public`; the runtime, like the spec, reads `public`.
  const ecdh = { name: "X25519", public: reviewer };
  const shared = await crypto.subtle.deriveBits(ecdh as SubtleCryptoDeriveKeyAlgorithm, eph.privateKey, 256);
  const hkdf = await crypto.subtle.importKey("raw", shared, "HKDF", false, ["deriveKey"]);
  const salt = new Uint8Array(64);
  salt.set(epk);
  salt.set(reviewerRaw, 32);
  const aes = await crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt, info: INFO },
    hkdf,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"],
  );
  const header = new Uint8Array(33);
  header[0] = VERSION;
  header.set(epk, 1);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: header }, aes, new TextEncoder().encode(plaintext)),
  );
  const out = new Uint8Array(header.length + iv.length + ct.length);
  out.set(header);
  out.set(iv, header.length);
  out.set(ct, header.length + iv.length);
  return toB64u(out);
}

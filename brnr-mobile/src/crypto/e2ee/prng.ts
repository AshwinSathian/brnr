import * as Crypto from "expo-crypto";
import nacl from "tweetnacl";

let naclPrngInitialized = false;

function fillFromWebCrypto(target: Uint8Array, size: number): boolean {
  const webCrypto = globalThis.crypto;
  if (!webCrypto || typeof webCrypto.getRandomValues !== "function") {
    return false;
  }

  // getRandomValues has per-call size limits in some environments.
  let offset = 0;
  while (offset < size) {
    const length = Math.min(65536, size - offset);
    const chunk = target.subarray(offset, offset + length);
    webCrypto.getRandomValues(chunk);
    offset += length;
  }
  return true;
}

function fillSecureRandom(target: Uint8Array, size: number): void {
  try {
    const bytes = Crypto.getRandomBytes(size);
    target.set(bytes.subarray(0, size));
    return;
  } catch {
    // Fall through to WebCrypto if available.
  }

  if (fillFromWebCrypto(target, size)) {
    return;
  }

  throw new Error("NO_SECURE_RANDOM_SOURCE");
}

export function ensureNaclPrng(): void {
  if (naclPrngInitialized) return;
  nacl.setPRNG((target, size) => {
    fillSecureRandom(target, size);
  });
  naclPrngInitialized = true;
}

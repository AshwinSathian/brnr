/**
 * BRNR's KDF — standard RFC 5869 HKDF-SHA256 (extract + expand). Domain
 * separation between each derivation is via the `info` parameter rather than
 * a hash-then-concat label, per the HKDF spec.
 */
import { hkdf } from "@noble/hashes/hkdf";
import { sha256 } from "@noble/hashes/sha256";
import { bytesToB64, b64ToBytes, bytesToUtf8, utf8ToBytes, concatBytes } from "./codec";

/**
 * RFC 5869 HKDF-SHA256, extract-then-expand in one call.
 * @param ikm Input keying material.
 * @param salt Optional non-secret salt. Defaults to a zero-filled string of
 *   HashLen octets per the RFC when omitted.
 * @param info Optional context/application-specific info.
 * @param length Desired output length in octets (defaults to 32).
 */
export function hkdfSha256(params: {
  ikm: Uint8Array;
  salt?: Uint8Array;
  info?: Uint8Array;
  length?: number;
}): Uint8Array {
  return hkdf(sha256, params.ikm, params.salt, params.info, params.length ?? 32);
}

function derive32(ikm: Uint8Array, info: string): Uint8Array {
  return hkdfSha256({ ikm, info: utf8ToBytes(info) });
}

export function kdfRoot(
  rootKey: Uint8Array,
  dhOut: Uint8Array,
): Readonly<{ nextRootKey: Uint8Array; chainKey: Uint8Array }> {
  const ikm = concatBytes(rootKey, dhOut);
  return {
    nextRootKey: derive32(ikm, "brnr_e2ee_root_kdf"),
    chainKey: derive32(ikm, "brnr_e2ee_chain_kdf"),
  };
}

export function kdfChain(chainKey: Uint8Array): Readonly<{
  nextChainKey: Uint8Array;
  messageKey: Uint8Array;
}> {
  return {
    nextChainKey: derive32(chainKey, "brnr_e2ee_chain_next"),
    messageKey: derive32(chainKey, "brnr_e2ee_chain_msg"),
  };
}

export function bindMessageKey(
  messageKey: Uint8Array,
  adHash: Uint8Array,
): Uint8Array {
  return derive32(concatBytes(messageKey, adHash), "brnr_e2ee_ad_bind");
}

export function deriveSessionSeed(parts: Uint8Array[]): Uint8Array {
  let ikm = new Uint8Array(0);
  for (const part of parts) {
    ikm = concatBytes(ikm, part);
  }
  return derive32(ikm, "brnr_e2ee_session_seed");
}

export function deriveInitialRoot(seed: Uint8Array): Uint8Array {
  return derive32(seed, "brnr_e2ee_root_init");
}

export function deriveInitialSendChain(seed: Uint8Array): Uint8Array {
  return derive32(seed, "brnr_e2ee_send_init");
}

export function deriveAdHash(canonicalAd: string): Uint8Array {
  return sha256(utf8ToBytes(canonicalAd));
}

export { bytesToB64, b64ToBytes, bytesToUtf8, utf8ToBytes };

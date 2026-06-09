import nacl from "tweetnacl";
import * as naclUtil from "tweetnacl-util";

function utf8(v: string): Uint8Array {
  return naclUtil.decodeUTF8(v);
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

function hash32(input: Uint8Array): Uint8Array {
  return nacl.hash(input).slice(0, 32);
}

function labeledHash(label: string, ...parts: Uint8Array[]): Uint8Array {
  let data = utf8(label);
  for (const part of parts) {
    data = concat(data, part);
  }
  return hash32(data);
}

export function kdfRoot(
  rootKey: Uint8Array,
  dhOut: Uint8Array,
): Readonly<{ nextRootKey: Uint8Array; chainKey: Uint8Array }> {
  return {
    nextRootKey: labeledHash("rk_v2", rootKey, dhOut),
    chainKey: labeledHash("ck_v2", rootKey, dhOut),
  };
}

export function kdfChain(chainKey: Uint8Array): Readonly<{
  nextChainKey: Uint8Array;
  messageKey: Uint8Array;
}> {
  return {
    nextChainKey: labeledHash("next_ck_v2", chainKey),
    messageKey: labeledHash("msgk_v2", chainKey),
  };
}

export function bindMessageKey(
  messageKey: Uint8Array,
  adHash: Uint8Array,
): Uint8Array {
  return labeledHash("ad_bind_v2", messageKey, adHash);
}

export function deriveSessionSeed(parts: Uint8Array[]): Uint8Array {
  let seed = utf8("seed_v2");
  for (const part of parts) {
    seed = hash32(concat(seed, part));
  }
  return seed;
}

export function deriveInitialRoot(seed: Uint8Array): Uint8Array {
  return labeledHash("root_init_v2", seed);
}

export function deriveInitialSendChain(seed: Uint8Array): Uint8Array {
  return labeledHash("send_init_v2", seed);
}

export function deriveAdHash(canonicalAd: string): Uint8Array {
  return hash32(utf8(canonicalAd));
}

export function bytesToB64(v: Uint8Array): string {
  return naclUtil.encodeBase64(v);
}

export function b64ToBytes(v: string): Uint8Array {
  return naclUtil.decodeBase64(v);
}

export function bytesToUtf8(v: Uint8Array): string {
  return naclUtil.encodeUTF8(v);
}

export function utf8ToBytes(v: string): Uint8Array {
  return naclUtil.decodeUTF8(v);
}

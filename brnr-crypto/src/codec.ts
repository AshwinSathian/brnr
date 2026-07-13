/**
 * Byte/string codec helpers shared across @brnr/crypto. No protocol logic here.
 */
import * as naclUtil from "tweetnacl-util";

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

export function concatBytes(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

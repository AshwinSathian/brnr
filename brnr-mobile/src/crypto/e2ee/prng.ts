/**
 * Randomness for @brnr/e2ee on React Native (SPEC §19.1, THREATMODEL item 16).
 *
 * - `rng` is passed to createE2ee for the library's own draws.
 * - `installCryptoPolyfill` gives Hermes a globalThis.crypto.getRandomValues backed by
 *   expo-crypto. It must run before @brnr/e2ee or @noble/* is first loaded, because
 *   @noble/curves probes it once at load to blind secret scalar multiplications. The app
 *   entry (index.js) runs it before anything else.
 *
 * Both use the platform CSPRNG (expo-crypto) and throw if it is unavailable; there is no
 * fallback to a weaker source.
 */
import * as Crypto from "expo-crypto";
import type { Rng } from "@brnr/e2ee";

const MAX_GET_RANDOM_VALUES = 65536;
/** expo-crypto's getRandomBytes accepts at most 1,024 bytes per call. */
const EXPO_CHUNK = 1024;

export const rng: Rng = (n) => {
  const out = new Uint8Array(n);
  for (let o = 0; o < n; o += EXPO_CHUNK) {
    const len = Math.min(EXPO_CHUNK, n - o);
    const chunk = Crypto.getRandomBytes(len);
    if (!(chunk instanceof Uint8Array) || chunk.length !== len) throw new Error("NO_SECURE_RANDOM_SOURCE");
    out.set(chunk, o);
  }
  return out;
};

type GetRandomValues = <T extends ArrayBufferView | null>(array: T) => T;

export function installCryptoPolyfill(): void {
  const g = globalThis as { crypto?: { getRandomValues?: GetRandomValues } };
  if (typeof g.crypto?.getRandomValues === "function") return;
  const getRandomValues: GetRandomValues = (array) => {
    if (array === null || !ArrayBuffer.isView(array) || array instanceof Float32Array || array instanceof Float64Array)
      throw new TypeError("getRandomValues: integer typed array required");
    if (array.byteLength > MAX_GET_RANDOM_VALUES) throw new RangeError("getRandomValues: quota exceeded");
    const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
    bytes.set(rng(array.byteLength));
    return array;
  };
  if (g.crypto) Object.defineProperty(g.crypto, "getRandomValues", { value: getRandomValues });
  else Object.defineProperty(globalThis, "crypto", { value: { getRandomValues }, configurable: true });
}

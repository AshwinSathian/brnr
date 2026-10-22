// Hermes timing for the plan §6.4 / SPEC §17 worst case. Bench only: the RNG is a fast
// non-cryptographic PRNG, which is fine for timing and never used outside this file.
export let x = 0x9e3779b9;
export const rnd = (n) => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; b[i] = x & 255; } return b; };
globalThis.crypto = { getRandomValues: (a) => { const b = new Uint8Array(a.buffer, a.byteOffset, a.byteLength); b.set(rnd(b.length)); return a; } };

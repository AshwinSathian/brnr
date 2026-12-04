// brnr-e2ee 2.0 timings: the per-chat setup (identity, prekey, bundle, invite), the hybrid
// handshake (ML-KEM-1024 keygen, encaps, decaps), a normal message each way, and the worst-case
// decrypt (SPEC §15). Bench only: poly.mjs is a fast non-cryptographic PRNG.
import { rnd } from "./poly.mjs";
import { createE2ee } from "brnr-e2ee";
import { ml_kem1024 } from "@noble/post-quantum/ml-kem.js";

const log = typeof print === "function" ? print : console.log;
const e = createE2ee({ rng: rnd, now: () => new Date(Date.parse("2026-12-04T10:00:00.000Z")) });
const C = "a1b2c3d4e5f6";
const enc = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const ad = (from, to) => ({ conversationId: C, senderDeviceId: from.deviceId, recipientDeviceId: to.deviceId });
const runs = 11;
const clock = typeof performance === "object" ? () => performance.now() : () => Date.now();
const times = {};
const time = (name, fn) => {
  const t0 = clock();
  const out = fn();
  (times[name] ??= []).push(Math.round((clock() - t0) * 100) / 100);
  return out;
};

let worst, worstState, serialized2000;
for (let k = 0; k < runs; k++) {
  // Creator (responder, B) and joiner (initiator, A), as BRNR runs them.
  const B = time("generateIdentity", () => e.generateIdentity("bob-dev"));
  const A = e.generateIdentity("alice-dev");
  const prekey = time("generatePrekey", () => e.generatePrekey({ conversationId: C, prekeyId: 1 }));
  const bundle = time("buildBundle (1 ML-KEM keygen)", () => e.buildBundle({ device: B, prekey }));
  const invite = time("createInvite (1 ML-KEM keygen)", () => e.createInvite({ conversationId: C, bundle, prekey }));
  time("verifyBundle", () => e.verifyBundle({ conversationId: C, bundle, commitment: invite.commitment }));
  let a = time("initiateSession (1 ML-KEM encaps, 3 X25519)", () =>
    e.initiateSession({ conversationId: C, self: A, peerBundle: bundle, ...invite }),
  );
  let r = e.encrypt({ state: a, plaintext: enc("connect"), ad: ad(A, B) });
  a = r.state;
  const cand = time("acceptSession (1 ML-KEM keygen + decaps)", () =>
    e.acceptSession({ conversationId: C, self: B, message: r.message, lookupPrekey: (id) => (id === 1 ? prekey : undefined) }),
  );
  let b = e.decrypt({ state: cand, message: r.message, expectedAd: ad(A, B) }).state;
  r = time("encrypt", () => e.encrypt({ state: b, plaintext: enc("hello"), ad: ad(B, A) }));
  b = r.state;
  a = time("decrypt (with DH ratchet)", () => e.decrypt({ state: a, message: r.message, expectedAd: ad(B, A) })).state;

  if (k === 0) {
    // Worst case: 1,000 skips on a chain A never sees, a DH ratchet, then 1,000 more.
    for (let i = 0; i < 1000; i++) b = e.encrypt({ state: b, plaintext: enc("x"), ad: ad(B, A) }).state;
    r = e.encrypt({ state: a, plaintext: enc("turn"), ad: ad(A, B) });
    a = r.state;
    b = e.decrypt({ state: b, message: r.message, expectedAd: ad(A, B) }).state;
    for (let i = 0; i < 1001; i++) {
      r = e.encrypt({ state: b, plaintext: enc("y"), ad: ad(B, A) });
      b = r.state;
    }
    worst = r.message;
    worstState = a;
  }
  const out = time("worst-case decrypt (2,000 skips + DH ratchet)", () =>
    e.decrypt({ state: worstState, message: worst, expectedAd: ad(B, A) }),
  );
  serialized2000 ??= e.serializeState(out.state);
  time("parseState (2,000 skipped keys)", () => e.parseState(serialized2000));

  // The raw primitive, for comparison with the library calls above.
  const seed = rnd(64);
  const keys = time("ml_kem1024.keygen", () => ml_kem1024.keygen(seed));
  const { cipherText } = time("ml_kem1024.encapsulate", () => ml_kem1024.encapsulate(keys.publicKey, rnd(32)));
  time("ml_kem1024.decapsulate", () => ml_kem1024.decapsulate(cipherText, keys.secretKey));
}
const med = (v) => v.slice().sort((p, q) => p - q)[v.length >> 1];
log(
  JSON.stringify({
    engine: typeof HermesInternal === "object" ? "hermes" : "node",
    runs,
    medianMs: Object.fromEntries(Object.entries(times).map(([n, v]) => [n, med(v)])),
    allMs: times,
  }),
);

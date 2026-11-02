import { rnd } from "./poly.mjs";
import { createE2ee, SUITES } from "brnr-e2ee";

const log = typeof print === "function" ? print : console.log;
let t = Date.parse("2026-10-22T10:00:00.000Z");
const e = createE2ee({ rng: rnd, now: () => new Date(t) });
const C = "a1b2c3d4e5f6";
const enc = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const A = e.generateDeviceIdentity("alice-dev"), B = e.generateDeviceIdentity("bob-dev");
const spk = e.generateSignedPrekey(B, 1);
const otps = e.generateOneTimePrekeys(1, 2);
// Suite v2 (SUITES[0]) names the recipient in the AD.
const ad = (d) => ({ conversationId: C, senderDeviceId: d.deviceId, recipientDeviceId: (d === A ? B : A).deviceId, suite: SUITES[0], v: 2 });
const bundle = (otp) => ({ ...e.buildDeviceBundle({ device: B, spk }), otp: { otpId: otp.otpId, pk: otp.pk } });
const accept = (m, existing) => e.acceptSession({ conversationId: C, self: B, expectedPeerBoxPk: A.boxPk, expectedPeerSignPk: A.signPk, message: m,
  lookupSpk: () => spk, lookupOtp: (id) => otps.find((o) => o.otpId === id), seenHandshake: () => false, ...(existing ? { existing } : {}) });
// Establish.
let a = e.initiateSession({ conversationId: C, self: A, peerBundle: bundle(otps[0]) });
let r = e.encrypt({ state: a, plaintext: enc("hi"), ad: ad(A) }); a = r.state;
let b = e.decrypt({ state: accept(r.message), message: r.message, expectedAd: ad(A) }).state;
r = e.encrypt({ state: b, plaintext: enc("reply"), ad: ad(B) }); b = r.state;
a = e.decrypt({ state: a, message: r.message, expectedAd: ad(B) }).state;
// Bob sends 1000 on chain X that Alice never sees.
for (let i = 0; i < 1000; i++) { r = e.encrypt({ state: b, plaintext: enc("x"), ad: ad(B) }); b = r.state; }
// Alice → Bob: Bob DH-ratchets.
r = e.encrypt({ state: a, plaintext: enc("turn"), ad: ad(A) }); a = r.state;
b = e.decrypt({ state: b, message: r.message, expectedAd: ad(A) }).state;
// Bob sends 1001 on chain Y; Alice receives only the last.
let last; for (let i = 0; i < 1001; i++) { r = e.encrypt({ state: b, plaintext: enc("y"), ad: ad(B) }); b = r.state; last = r.message; }
// Conflict-flow accept with 4-DH: Alice re-initiates with the second OTP.
const a2 = e.initiateSession({ conversationId: C, self: A, peerBundle: bundle(otps[1]), existing: a });
const conflict = e.encrypt({ state: a2, plaintext: enc("re"), ad: ad(A) }).message;
const runs = 5, times = { worstDecrypt: [], conflictAccept: [], parseState2000: [] };
for (let k = 0; k < runs; k++) {
  let t0 = Date.now(); const out = e.decrypt({ state: a, message: last, expectedAd: ad(B) }); times.worstDecrypt.push(Date.now() - t0);
  t0 = Date.now();
  try { e.decrypt({ state: b, message: conflict, expectedAd: ad(A) }); } catch (err) { if (err.code !== "E2EE_SESSION_CONFLICT") throw err; }
  e.decrypt({ state: accept(conflict, b), message: conflict, expectedAd: ad(A) }); times.conflictAccept.push(Date.now() - t0);
  const ser = e.serializeState(out.state); t0 = Date.now(); e.parseState(ser); times.parseState2000.push(Date.now() - t0);
}
const med = (v) => v.slice().sort((p, q) => p - q)[v.length >> 1];
log(JSON.stringify({ engine: typeof HermesInternal === "object" ? "hermes" : "node", runs,
  worstDecryptMs: { median: med(times.worstDecrypt), all: times.worstDecrypt },
  conflictAccept4DhMs: { median: med(times.conflictAccept), all: times.conflictAccept },
  parseStateAt2000SkippedMs: { median: med(times.parseState2000), all: times.parseState2000 } }));

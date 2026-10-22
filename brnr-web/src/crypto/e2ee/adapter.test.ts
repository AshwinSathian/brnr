// The web adapter (index.ts) as Bob, against Alice built directly on @brnr/e2ee.
import "fake-indexeddb/auto";
import { createE2ee, SUITES, type DeviceBundleV2, type DeviceIdentityKeyPair, type MessageV2, type SessionState } from "@brnr/e2ee";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  acknowledgePeerIdentityChange,
  decryptIncoming,
  encryptOutgoing,
  forgetChat,
  getDeviceId,
  isPeerBlocked,
  observePeerBundle,
  prekeyPublishPayloads,
  resetForTests,
} from "./index";
import { DB_NAME } from "./store";

const CHAT = "a1b2c3d4e5f6";
const ALICE_PID = "aliceParticipant01";
const lib = createE2ee();
const live = () => true;

function deleteDb(): Promise<void> {
  return new Promise((r) => {
    const q = indexedDB.deleteDatabase(DB_NAME);
    q.onsuccess = q.onerror = q.onblocked = () => r();
  });
}

/** Alice: a peer device on the bare library. */
function peer(deviceId = "alice-dev") {
  const self = lib.generateDeviceIdentity(deviceId);
  const spk = lib.generateSignedPrekey(self, 1);
  const bundle = lib.buildDeviceBundle({ device: self, spk });
  let state: SessionState | null = null;
  const ad = { conversationId: CHAT, senderDeviceId: self.deviceId, suite: SUITES[0]!, v: 2 as const };
  return {
    self,
    bundle,
    send(to: DeviceBundleV2, text: string, as: DeviceIdentityKeyPair = self): MessageV2 {
      state ??= lib.initiateSession({ conversationId: CHAT, self: as, peerBundle: to });
      const r = lib.encrypt({ state, plaintext: new TextEncoder().encode(text), ad: { ...ad, senderDeviceId: as.deviceId } });
      state = r.state;
      return r.message;
    },
  };
}

/** Bob's bundle as the server serves it: one OTP popped from what Bob published. */
let pool: Array<{ otpId: number; pk: string }> = [];
async function bobBundle(): Promise<DeviceBundleV2> {
  const p = await prekeyPublishPayloads(CHAT, "bobParticipant0001");
  await p.onPublished();
  pool.push(...(p.otps?.otps ?? []));
  const otp = pool.shift()!;
  return { ...p.bundle.bundle, otp: { otpId: otp.otpId, pk: otp.pk } };
}

beforeEach(async () => {
  pool = [];
  await resetForTests();
  await deleteDb();
});
afterEach(() => resetForTests());

describe("web adapter", () => {
  it("decrypts a founding message from the pinned peer", async () => {
    const alice = peer();
    expect(await observePeerBundle(CHAT, ALICE_PID, alice.bundle)).toEqual({ verified: true, blocked: false });
    const m = alice.send(await bobBundle(), "hello bob");
    expect(await decryptIncoming(CHAT, alice.self.deviceId, lib.canonicalJson(m), live)).toEqual({ kind: "text", text: "hello bob" });
  });

  it("F-4: a handshake whose initiatorBoxPk differs from the pin → E2EE_IDENTITY_MISMATCH", async () => {
    const alice = peer();
    await observePeerBundle(CHAT, ALICE_PID, alice.bundle);
    // Mallory uses Alice's deviceId and AD but her own box key.
    const mallory = peer(alice.self.deviceId);
    const m = mallory.send(await bobBundle(), "it's alice, honest");
    expect(m.handshake!.initiatorBoxPk).not.toBe(alice.self.boxPk);
    expect(await decryptIncoming(CHAT, alice.self.deviceId, lib.canonicalJson(m), live)).toMatchObject({
      kind: "failed",
      code: "E2EE_IDENTITY_MISMATCH",
      recovery: false,
    });
    // The genuine Alice still gets through afterwards.
    const ok = alice.send(await bobBundle(), "real");
    expect(await decryptIncoming(CHAT, alice.self.deviceId, lib.canonicalJson(ok), live)).toEqual({ kind: "text", text: "real" });
  });

  it("keeps messages from an unpinned sender pending instead of trusting the message", async () => {
    const alice = peer();
    const m = alice.send(await bobBundle(), "early");
    expect(await decryptIncoming(CHAT, alice.self.deviceId, lib.canonicalJson(m), live)).toEqual({ kind: "pending", reason: "no-pin" });
    await observePeerBundle(CHAT, ALICE_PID, alice.bundle);
    expect(await decryptIncoming(CHAT, alice.self.deviceId, lib.canonicalJson(m), live)).toEqual({ kind: "text", text: "early" });
  });

  it("rejects tampered bundles and blocks on a key change until acknowledged", async () => {
    const alice = peer();
    expect(await observePeerBundle(CHAT, ALICE_PID, { ...alice.bundle, spkPk: peer().bundle.spkPk })).toEqual({ verified: false });
    expect(await observePeerBundle(CHAT, ALICE_PID, alice.bundle)).toEqual({ verified: true, blocked: false });
    const rekeyed = peer(alice.self.deviceId);
    expect(await observePeerBundle(CHAT, ALICE_PID, rekeyed.bundle)).toEqual({ verified: true, blocked: true });
    expect(await isPeerBlocked(CHAT, ALICE_PID)).toBe(true);
    expect(await encryptOutgoing(CHAT, ALICE_PID, "x")).toBeNull();
    const m = rekeyed.send(await bobBundle(), "new keys");
    expect(await decryptIncoming(CHAT, alice.self.deviceId, lib.canonicalJson(m), live)).toEqual({ kind: "pending", reason: "blocked" });
    await acknowledgePeerIdentityChange(CHAT, ALICE_PID);
    expect(await isPeerBlocked(CHAT, ALICE_PID)).toBe(false);
    expect(await decryptIncoming(CHAT, alice.self.deviceId, lib.canonicalJson(m), live)).toEqual({ kind: "text", text: "new keys" });
  });

  it("hands a served OTP to exactly one initiation", async () => {
    const alice = peer();
    const [otp] = lib.generateOneTimePrekeys(7, 1);
    await observePeerBundle(CHAT, ALICE_PID, { ...alice.bundle, otp: { otpId: otp!.otpId, pk: otp!.pk } });
    const first = JSON.parse((await encryptOutgoing(CHAT, ALICE_PID, "one"))!) as MessageV2;
    expect(first.handshake!.otpId).toBe(7);
    await forgetChat(CHAT);
    await observePeerBundle(CHAT, ALICE_PID, alice.bundle);
    const second = JSON.parse((await encryptOutgoing(CHAT, ALICE_PID, "two"))!) as MessageV2;
    expect(second.handshake!.otpId).toBeUndefined();
  });

  it("produces canonical bodies the server accepts, and hides control messages", async () => {
    const alice = peer();
    await observePeerBundle(CHAT, ALICE_PID, alice.bundle);
    const body = (await encryptOutgoing(CHAT, ALICE_PID, "hi"))!;
    expect(lib.canonicalJson(lib.parseMessage(body))).toBe(body);
    const m = lib.parseMessage(body);
    expect(m.ad).toEqual({ conversationId: CHAT, senderDeviceId: await getDeviceId(), suite: SUITES[0], v: 2 });
    const control = alice.send(await bobBundle(), '{"_brnrControl":"session-refresh"}');
    expect(await decryptIncoming(CHAT, alice.self.deviceId, lib.canonicalJson(control), live)).toEqual({ kind: "control" });
  });
});

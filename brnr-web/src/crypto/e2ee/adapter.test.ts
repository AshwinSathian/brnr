// The web adapter (index.ts) as Bob, against Alice built directly on @brnr/e2ee.
import "fake-indexeddb/auto";
import { createE2ee, SUITES, type DeviceBundleV2, type DeviceIdentityKeyPair, type MessageV2, type SessionState } from "@brnr/e2ee";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  acknowledgePeerIdentityChange,
  decryptIncoming,
  encryptOutgoing,
  forgetChat,
  getDeviceId,
  hasPeerPin,
  helloBundle,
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
    expect(await isPeerBlocked(CHAT)).toBe(true);
    expect(await encryptOutgoing(CHAT, "x")).toBeNull();
    const m = rekeyed.send(await bobBundle(), "new keys");
    expect(await decryptIncoming(CHAT, alice.self.deviceId, lib.canonicalJson(m), live)).toEqual({ kind: "pending", reason: "blocked" });
    await acknowledgePeerIdentityChange(CHAT);
    expect(await isPeerBlocked(CHAT)).toBe(false);
    expect(await decryptIncoming(CHAT, alice.self.deviceId, lib.canonicalJson(m), live)).toEqual({ kind: "text", text: "new keys" });
  });

  it("M2: a server-sent wipe deletes sessions but keeps the pin", async () => {
    const alice = peer();
    await observePeerBundle(CHAT, ALICE_PID, alice.bundle);
    await forgetChat(CHAT, { dropPin: false });
    expect(await hasPeerPin(CHAT)).toBe(true);
    expect(await observePeerBundle(CHAT, ALICE_PID, peer(alice.self.deviceId).bundle)).toEqual({ verified: true, blocked: true });
  });

  it("H1: the hello bundle never consumes OTPs; the post-hello publish carries them", async () => {
    await helloBundle();
    const p = await prekeyPublishPayloads(CHAT, "bobParticipant0001");
    expect(p.otps?.otps.length).toBe(20);
    const again = await prekeyPublishPayloads(CHAT, "bobParticipant0001");
    expect(again.otps).toBeNull();
    // Another chat has its own pool, so it gets its own batch (M1).
    expect((await prekeyPublishPayloads("zzzzzzzzzzzz", "bobParticipant0001")).otps?.otps.length).toBe(20);
  });

  it("a second identity served for another participant blocks the chat (1:1 TOFU)", async () => {
    const alice = peer();
    await observePeerBundle(CHAT, ALICE_PID, alice.bundle);
    const intruder = peer("intruder-dev");
    expect(await observePeerBundle(CHAT, "someoneElse000001", intruder.bundle)).toEqual({ verified: true, blocked: true });
    expect(await hasPeerPin(CHAT)).toBe(true);
    const m = intruder.send(await bobBundle(), "hi");
    expect(await decryptIncoming(CHAT, "intruder-dev", lib.canonicalJson(m), live)).toEqual({ kind: "pending", reason: "blocked" });
    // Messages from the old device are not accepted either: the pin moved.
    const old = alice.send(await bobBundle(), "old");
    expect(await decryptIncoming(CHAT, alice.self.deviceId, lib.canonicalJson(old), live)).toEqual({ kind: "pending", reason: "no-pin" });
  });

  it("H2: pins live per chat in IndexedDB, so another tab's writes never erase them", async () => {
    const alice = peer();
    await observePeerBundle(CHAT, ALICE_PID, alice.bundle);
    await observePeerBundle(CHAT, ALICE_PID, peer(alice.self.deviceId).bundle); // key change → blocked
    await resetForTests(); // "another tab" with fresh memory
    await observePeerBundle("zzzzzzzzzzzz", "otherPeer00000001", peer("other-dev").bundle);
    await forgetChat("zzzzzzzzzzzz", { dropPin: true });
    await resetForTests();
    expect(await isPeerBlocked(CHAT)).toBe(true);
    expect(await hasPeerPin(CHAT)).toBe(true);
  });

  it("L3: a cached bundle older than 25 minutes is not used to initiate", async () => {
    vi.useFakeTimers({ now: Date.parse("2026-10-22T10:00:00.000Z"), toFake: ["Date"] });
    try {
      const alice = peer();
      await observePeerBundle(CHAT, ALICE_PID, alice.bundle);
      vi.setSystemTime(Date.parse("2026-10-22T10:26:00.000Z"));
      expect(await encryptOutgoing(CHAT, "late")).toBeNull();
      await observePeerBundle(CHAT, ALICE_PID, alice.bundle);
      expect(await encryptOutgoing(CHAT, "fresh")).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("hands a served OTP to exactly one initiation", async () => {
    const alice = peer();
    const [otp] = lib.generateOneTimePrekeys(7, 1);
    await observePeerBundle(CHAT, ALICE_PID, { ...alice.bundle, otp: { otpId: otp!.otpId, pk: otp!.pk } });
    const first = JSON.parse((await encryptOutgoing(CHAT, "one"))!) as MessageV2;
    expect(first.handshake!.otpId).toBe(7);
    await forgetChat(CHAT, { dropPin: true });
    await observePeerBundle(CHAT, ALICE_PID, alice.bundle);
    const second = JSON.parse((await encryptOutgoing(CHAT, "two"))!) as MessageV2;
    expect(second.handshake!.otpId).toBeUndefined();
  });

  it("produces canonical bodies the server accepts, and hides control messages", async () => {
    const alice = peer();
    await observePeerBundle(CHAT, ALICE_PID, alice.bundle);
    const body = (await encryptOutgoing(CHAT, "hi"))!;
    expect(lib.canonicalJson(lib.parseMessage(body))).toBe(body);
    const m = lib.parseMessage(body);
    expect(m.ad).toEqual({ conversationId: CHAT, senderDeviceId: await getDeviceId(), suite: SUITES[0], v: 2 });
    const control = alice.send(await bobBundle(), '{"_brnrControl":"session-refresh"}');
    expect(await decryptIncoming(CHAT, alice.self.deviceId, lib.canonicalJson(control), live)).toEqual({ kind: "control" });
  });
});

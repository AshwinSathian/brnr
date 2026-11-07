// The web KeyStore against the shared BRNR flows: crash injection (ported from the library's
// test/store.ts crash points), the pinned-key check, recovery and the delete path.
import "fake-indexeddb/auto";
import {
  deleteConversationSession,
  maintainSession,
  receiveMessage,
  refreshPrekeys,
  sendText,
  type BrnrE2ee,
  type PinnedPeer,
} from "@brnr/contracts";
import { createE2ee, withSession, type DeviceBundleV2, type MessageV2 } from "brnr-e2ee";
import { describe, expect, it } from "vitest";
import { openE2eeDb, WebKeyStore } from "./store";

/** Crash points mirroring the library's reference store (test/store.ts). */
type CrashPoint = "put:before" | "put:mid-tx" | "put:after" | "deleteOtp:before";

class Crash extends Error {
  constructor(readonly point: CrashPoint) {
    super(`crash at ${point}`);
  }
}

class CrashingStore extends WebKeyStore {
  crashAt: CrashPoint | null = null;
  protected override checkpoint(point: string, tx?: IDBTransaction): void {
    if (this.crashAt !== point) return;
    this.crashAt = null;
    tx?.abort();
    throw new Crash(point);
  }
}

const CONV = "a1b2c3d4e5f6";
let dbSeq = 0;

function clock(start = Date.parse("2026-10-22T10:00:00.000Z")) {
  return {
    t: start,
    now() {
      return new Date(this.t);
    },
    advance(ms: number) {
      this.t += ms;
    },
  };
}

type Dev = BrnrE2ee & { store: CrashingStore; pin: PinnedPeer; bundle(): Promise<DeviceBundleV2> };

async function device(name: string, c = clock()): Promise<Dev> {
  const e2ee = createE2ee({ now: () => c.now() });
  const store = new CrashingStore(await openE2eeDb(`test-${name}-${++dbSeq}`));
  const self = e2ee.generateDeviceIdentity(`${name}-dev`);
  const pool: Array<{ otpId: number; pk: string }> = [];
  return {
    e2ee,
    store,
    self,
    pin: { deviceId: self.deviceId, signPk: self.signPk, boxPk: self.boxPk, status: "ok" },
    async bundle() {
      // What the server serves: one OTP popped from what was published.
      const { spk, unpublishedOtps } = await refreshPrekeys(e2ee, self, store, CONV, c.t);
      pool.push(...unpublishedOtps);
      const otp = pool.shift()!;
      return { ...e2ee.buildDeviceBundle({ device: self, spk }), otp: { otpId: otp.otpId, pk: otp.pk } };
    },
  };
}

const send = (from: Dev, to: Dev, text: string, bundle: DeviceBundleV2 | null = null) =>
  sendText(from, CONV, to.pin, text, () => bundle);
const recv = (at: Dev, from: Dev, m: MessageV2, live = true) => receiveMessage(at, CONV, from.pin, m, live);
const stateOf = async (d: Dev, peer: Dev) => {
  const raw = (await d.store.getSession(peer.self.deviceId, CONV))?.serialized;
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
};
const noop = (d: Dev, peer: Dev) =>
  withSession(d.e2ee, d.store, peer.self.deviceId, CONV, () => Promise.resolve({ state: null, tracker: null, result: 0 }));

describe("web KeyStore: first contact (SPEC §8.3, §8.5)", () => {
  it("accepts, persists, deletes the OTP only after the session is durable, records the replay digest", async () => {
    const [a, b] = [await device("alice"), await device("bob")];
    const bundle = await b.bundle();
    const m = (await send(a, b, "hello", bundle))!;
    const otpId = m.handshake!.otpId!;
    expect(await b.store.getOtp(otpId)).toBeDefined();
    expect(await recv(b, a, m)).toMatchObject({ ok: true, text: "hello", control: false });
    expect(await b.store.getOtp(otpId)).toBeUndefined();
    expect(await b.store.hasAcceptedHandshake(m.handshake!.spkId, b.e2ee.handshakeDigest(m.handshake!))).toBe(true);
    await noop(b, a);
    expect((await stateOf(b, a))!["pendingOtpDeletes"]).toEqual([]);
    expect((await recv(a, b, (await send(b, a, "reply"))!)).ok).toBe(true);
  });
});

describe("web KeyStore crash injection (library test/store.ts crash points)", () => {
  const points: CrashPoint[] = ["put:before", "put:mid-tx", "put:after", "deleteOtp:before"];
  for (const point of points)
    it(`crash at ${point}: nothing deleted early, and the next call repairs`, async () => {
      const [a, b] = [await device("alice"), await device("bob")];
      const m = (await send(a, b, "founding", await b.bundle()))!;
      const otpId = m.handshake!.otpId!;
      const digest = b.e2ee.handshakeDigest(m.handshake!);
      b.store.crashAt = point;
      const first = await recv(b, a, m).then(
        (r) => r,
        (e: unknown) => e,
      );
      const persisted = (await stateOf(b, a)) !== null;
      // One transaction: never a session without its records, never records without the session.
      if (!persisted) {
        expect(await b.store.getOtp(otpId)).toBeDefined();
        expect(await b.store.hasAcceptedHandshake(m.handshake!.spkId, digest)).toBe(false);
      } else {
        expect(await b.store.hasAcceptedHandshake(m.handshake!.spkId, digest)).toBe(true);
      }
      if (first instanceof Crash) {
        if (!persisted) expect(await recv(b, a, m)).toMatchObject({ ok: true, text: "founding" });
      } else expect(first).toMatchObject({ ok: true, text: "founding" });
      await noop(b, a);
      expect(await b.store.getOtp(otpId)).toBeUndefined();
      expect(await b.store.hasAcceptedHandshake(m.handshake!.spkId, digest)).toBe(true);
      const st = (await stateOf(b, a))!;
      expect(st["pendingOtpDeletes"]).toEqual([]);
      expect(st["pendingReplayRecords"]).toEqual([]);
      expect(await recv(b, a, (await send(a, b, "after"))!)).toMatchObject({ ok: true, text: "after" });
    });

  it("a version mismatch aborts the whole transaction", async () => {
    const [a, b] = [await device("alice"), await device("bob")];
    await recv(b, a, (await send(a, b, "x", await b.bundle()))!);
    const before = await b.store.getSession(a.self.deviceId, CONV);
    await expect(b.store.putSession(a.self.deviceId, CONV, "{}", 999, { deleteOtpIds: [2] })).rejects.toThrow(
      "version mismatch",
    );
    expect(await b.store.getSession(a.self.deviceId, CONV)).toEqual(before);
    expect(await b.store.getOtp(2)).toBeDefined();
  });

  it("ignores a replay record whose SPK is gone, and deletes an SPK's replay set with it", async () => {
    const [a, b] = [await device("alice"), await device("bob")];
    const m = (await send(a, b, "x", await b.bundle()))!;
    await recv(b, a, m);
    const spkId = m.handshake!.spkId;
    await b.store.deleteSpk(spkId);
    expect(await b.store.hasAcceptedHandshake(spkId, b.e2ee.handshakeDigest(m.handshake!))).toBe(false);
    await b.store.putSession(a.self.deviceId, CONV, null, (await b.store.getSession(a.self.deviceId, CONV))!.version, {
      acceptedHandshakes: [{ spkId, hsDigest: b.e2ee.handshakeDigest(m.handshake!) }],
    });
    expect(await b.store.hasAcceptedHandshake(spkId, b.e2ee.handshakeDigest(m.handshake!))).toBe(false);
  });
});

describe("pinned peer key (SPEC §19.4, F-4)", () => {
  it("a handshake whose initiatorBoxPk differs from the pin fails with E2EE_IDENTITY_MISMATCH and changes nothing", async () => {
    const [a, b, mallory] = [await device("alice"), await device("bob"), await device("mallory")];
    // Mallory initiates with Bob's real bundle but claims to be Alice's device.
    const fake = mallory.e2ee.generateDeviceIdentity(a.self.deviceId);
    const forger: Dev = { ...mallory, self: fake };
    const m = (await send(forger, b, "i am alice", await b.bundle()))!;
    expect(m.handshake!.initiatorBoxPk).not.toBe(a.pin.boxPk);
    expect(await recv(b, a, m)).toEqual({ ok: false, code: "E2EE_IDENTITY_MISMATCH", recovery: false });
    expect(await stateOf(b, a)).toBeNull();
    expect(await b.store.getOtp(m.handshake!.otpId!)).toBeDefined();
  });

  it("a blocked pin neither sends nor accepts", async () => {
    const [a, b] = [await device("alice"), await device("bob")];
    const blocked: PinnedPeer = { ...b.pin, status: "blocked" };
    expect(await sendText(a, CONV, blocked, "x", () => null)).toBeNull();
    const m = (await send(a, b, "x", await b.bundle()))!;
    expect(await receiveMessage(b, CONV, { ...a.pin, status: "blocked" }, m, true)).toMatchObject({
      ok: false,
      code: "PEER_BLOCKED",
    });
  });

  it("refuses to initiate from a bundle that does not match the pin", async () => {
    const [a, b, c] = [await device("alice"), await device("bob"), await device("carol")];
    expect(await send(a, b, "x", await c.bundle())).toBeNull();
    expect(await stateOf(a, b)).toBeNull();
  });
});

describe("recovery and the control message (SPEC §8.4)", () => {
  it("lost session: two sightings 10 min apart, re-initiation, control message, delivery restored", async () => {
    const c = clock();
    const [a, b] = [await device("alice", c), await device("bob", c)];
    const opts = (bundle: DeviceBundleV2 | null) => ({
      live: true,
      servedSpkId: null,
      skipTooLargeRepeated: false,
      takeBundle: () => bundle,
      now: c.t,
    });
    await recv(b, a, (await send(a, b, "1", await b.bundle()))!);
    await recv(a, b, (await send(b, a, "2"))!);
    await deleteConversationSession(b.e2ee, b.store, a.self.deviceId, CONV);
    expect(await b.store.getSession(a.self.deviceId, CONV)).toBeNull();

    expect(await recv(b, a, (await send(a, b, "lost 1"))!)).toMatchObject({ code: "E2EE_HANDSHAKE_REQUIRED", recovery: true });
    expect(await maintainSession(b, CONV, a.pin, opts(await a.bundle()))).toEqual({ control: null, needBundle: false });
    c.advance(10 * 60 * 1000);
    expect(await recv(b, a, (await send(a, b, "lost 2"))!)).toMatchObject({ recovery: true });
    expect(await maintainSession(b, CONV, a.pin, opts(null))).toEqual({ control: null, needBundle: true });
    const r = await maintainSession(b, CONV, a.pin, opts(await a.bundle()));
    expect(r.control?.handshake).toBeDefined();
    expect(await recv(a, b, r.control!)).toMatchObject({ ok: true, text: '{"_brnrControl":"session-refresh"}', control: true });
    expect(await recv(b, a, (await send(a, b, "restored"))!)).toMatchObject({ ok: true, text: "restored" });
    const t = JSON.parse((await b.store.getSession(a.self.deviceId, CONV))!.tracker!) as { attempts: number };
    expect(t.attempts).toBe(0);
  });

  it("null-state recovery needs the conversation to be live", async () => {
    const c = clock();
    const [a, b] = [await device("alice", c), await device("bob", c)];
    await recv(b, a, (await send(a, b, "1", await b.bundle()))!);
    await recv(a, b, (await send(b, a, "2"))!); // Alice's session is no longer pending
    await deleteConversationSession(b.e2ee, b.store, a.self.deviceId, CONV);
    expect(await recv(b, a, (await send(a, b, "x"))!, false)).toMatchObject({ code: "E2EE_HANDSHAKE_REQUIRED", recovery: false });
    expect(await b.store.getSession(a.self.deviceId, CONV)).toBeNull();
  });
});

describe("delete path (SPEC §8.5, §19.6, §19.11, §19.13)", () => {
  it("flushes pending OTP deletes and replay records, then removes session and tracker", async () => {
    const [a, b] = [await device("alice"), await device("bob")];
    const m = (await send(a, b, "x", await b.bundle()))!;
    await recv(b, a, m);
    const st = (await stateOf(b, a))!;
    // The lists stay in the stored state as a backup until the next write.
    expect(st["pendingOtpDeletes"]).toEqual([m.handshake!.otpId]);
    const calls: unknown[] = [];
    const put = b.store.putSession.bind(b.store);
    b.store.putSession = (...args) => {
      calls.push(args[4]);
      return put(...args);
    };
    await deleteConversationSession(b.e2ee, b.store, a.self.deviceId, CONV);
    expect(calls).toEqual([
      {
        deleteOtpIds: [m.handshake!.otpId],
        acceptedHandshakes: [{ spkId: m.handshake!.spkId, hsDigest: b.e2ee.handshakeDigest(m.handshake!) }],
      },
    ]);
    expect(await b.store.getOtp(m.handshake!.otpId!)).toBeUndefined();
    expect(await b.store.getSession(a.self.deviceId, CONV)).toBeNull();
  });

  it("an unreadable stored state is deleted instead of wedging the conversation", async () => {
    const [a, b] = [await device("alice"), await device("bob")];
    await b.store.putSession(a.self.deviceId, CONV, '{"sessionId":"v1"}', null, { tracker: "{}" });
    const m = (await send(a, b, "x", await b.bundle()))!;
    expect(await recv(b, a, m)).toMatchObject({ ok: false, code: "UNREADABLE_STATE" });
    expect(await b.store.getSession(a.self.deviceId, CONV)).toBeNull();
    expect(await recv(b, a, m)).toMatchObject({ ok: true, text: "x" });
  });
});


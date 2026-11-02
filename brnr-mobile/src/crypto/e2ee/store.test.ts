// MobileKeyStore against the shared BRNR flows: crash injection at every crash point of the
// library's reference store (test/store.ts), the version-aware tombstone sweep (plan R4-5,
// R5-5), power-loss rollback, the delete path and the F-4 pinned-key check.
import { randomBytes } from "crypto";
import {
  deleteConversationSession,
  receiveMessage,
  refreshPrekeys,
  sendText,
  type BrnrE2ee,
  type PinnedPeer,
} from "@brnr/contracts";
import { createE2ee, withSession, type DeviceBundleV2, type MessageV2 } from "brnr-e2ee";
import { Crash, MobileKeyStore, REDELIVERY_WINDOW_MS, type CrashPoint, type FileApi, type SecretApi } from "./store";

const CONV = "a1b2c3d4e5f6";
const rand = (n: number) => new Uint8Array(randomBytes(n));

/** In-memory files and secrets. `snapshot`/`restore` model power loss of unsynced writes. */
function memory() {
  const files = new Map<string, Uint8Array>();
  const secrets = new Map<string, string>();
  const fileApi: FileApi = {
    read: async (n) => files.get(n) ?? null,
    write: async (n, b) => void files.set(n, b.slice()),
    remove: async (n) => void files.delete(n),
    list: async () => [...files.keys()],
  };
  const secretApi: SecretApi = {
    get: async (k) => secrets.get(k) ?? null,
    set: async (k, v) => void secrets.set(k, v),
    remove: async (k) => void secrets.delete(k),
  };
  return { files, secrets, fileApi, secretApi };
}

type Dev = BrnrE2ee & {
  store: MobileKeyStore;
  pin: PinnedPeer;
  mem: ReturnType<typeof memory>;
  clock: { t: number };
  bundle(): Promise<DeviceBundleV2>;
};

async function device(name: string, clock = { t: Date.parse("2026-10-22T10:00:00.000Z") }): Promise<Dev> {
  const mem = memory();
  const e2ee = createE2ee({ rng: rand, now: () => new Date(clock.t) });
  const store = await MobileKeyStore.open(mem.fileApi, mem.secretApi, rand, () => clock.t);
  if (store.fresh) await store.markContainerReady();
  const self = e2ee.generateDeviceIdentity(`${name}-dev`);
  const pool: Array<{ otpId: number; pk: string }> = [];
  return {
    e2ee,
    store,
    self,
    mem,
    clock,
    pin: { deviceId: self.deviceId, signPk: self.signPk, boxPk: self.boxPk, status: "ok" },
    async bundle() {
      const { spk, unpublishedOtps } = await refreshPrekeys(e2ee, self, store, CONV, clock.t);
      pool.push(...unpublishedOtps);
      const otp = pool.shift()!;
      return { ...e2ee.buildDeviceBundle({ device: self, spk }), otp: { otpId: otp.otpId, pk: otp.pk } };
    },
  };
}

const send = (from: Dev, to: Dev, text: string, bundle: DeviceBundleV2 | null = null) =>
  sendText(from, CONV, to.pin, text, () => bundle);
const recv = (at: Dev, from: Dev, m: MessageV2) => receiveMessage(at, CONV, from.pin, m, true);
const stateOf = async (d: Dev, peer: Dev) => {
  const raw = (await d.store.getSession(peer.self.deviceId, CONV))?.serialized;
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
};
const noop = (d: Dev, peer: Dev) =>
  withSession(d.e2ee, d.store, peer.self.deviceId, CONV, async () => ({ state: null, tracker: null, result: 0 }));

describe("mobile KeyStore: first contact", () => {
  it("accepts, deletes the OTP after the session is durable, records the replay digest", async () => {
    const [a, b] = [await device("alice"), await device("bob")];
    const m = (await send(a, b, "hello", await b.bundle()))!;
    expect(await recv(b, a, m)).toMatchObject({ ok: true, text: "hello", control: false });
    expect(await b.store.getOtp(m.handshake!.otpId!)).toBeUndefined();
    expect(await b.store.hasAcceptedHandshake(m.handshake!.spkId, b.e2ee.handshakeDigest(m.handshake!))).toBe(true);
    expect((await recv(a, b, (await send(b, a, "reply"))!)).ok).toBe(true);
  });

  it("stores everything encrypted: no key or plaintext appears in any file", async () => {
    const [a, b] = [await device("alice"), await device("bob")];
    await recv(b, a, (await send(a, b, "secret words", await b.bundle()))!);
    for (const bytes of b.mem.files.values()) {
      const text = Buffer.from(bytes).toString("latin1");
      expect(text).not.toContain("secret");
      expect(text).not.toContain(a.self.deviceId);
      expect(text).not.toContain('"rk"');
    }
    for (const v of b.mem.secrets.values()) expect(Buffer.byteLength(v)).toBeLessThanOrEqual(2048);
  });
});

describe("mobile KeyStore crash injection (library test/store.ts crash points)", () => {
  const points: CrashPoint[] = ["put:before", "put:after-session", "put:mid-device", "put:after", "deleteOtp:before"];
  for (const point of points)
    it(`crash at ${point}: never deletes early, and the next call repairs`, async () => {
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
      if (!persisted) expect(await b.store.getOtp(otpId)).toBeDefined();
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
});

describe("two-slot files and the tombstone sweep (plan §8.3, R4-5, R5-5)", () => {
  it("writes alternate slots; a corrupt newest slot falls back to the older one", async () => {
    const [a, b] = [await device("alice"), await device("bob")];
    await recv(b, a, (await send(a, b, "1", await b.bundle()))!);
    await recv(b, a, (await send(a, b, "2"))!);
    const slots = [...b.mem.files.keys()].filter((f) => f.startsWith("s-"));
    expect(slots.sort().map((f) => f.slice(-1))).toEqual(["A", "B"]);
    const v = (await b.store.getSession(a.self.deviceId, CONV))!.version;
    for (const f of slots) {
      const bytes = b.mem.files.get(f)!;
      if (new DataView(bytes.buffer, bytes.byteOffset).getUint32(0) === v) bytes[bytes.length - 1] ^= 1;
    }
    expect((await b.store.getSession(a.self.deviceId, CONV))!.version).toBe(v - 1);
  });

  it("power loss of the session slot keeps the OTP (version-aware sweep)", async () => {
    const [a, b] = [await device("alice"), await device("bob")];
    const m = (await send(a, b, "x", await b.bundle()))!;
    const otpId = m.handshake!.otpId!;
    // The tombstone write survives but the newer session slot is lost: crash before the
    // OTP delete, then drop every session slot (rolled back to "never written").
    b.store.crashAt = "deleteOtp:before";
    await recv(b, a, m).catch(() => undefined);
    for (const f of [...b.mem.files.keys()]) if (f.startsWith("s-")) b.mem.files.delete(f);
    await b.store.sweepTombstones();
    expect(await b.store.getOtp(otpId)).toBeDefined(); // no slot, no marker, fresh tombstone
    b.clock.t += REDELIVERY_WINDOW_MS + 1;
    await b.store.sweepTombstones();
    expect(await b.store.getOtp(otpId)).toBeUndefined(); // older than the redelivery window
  });

  it("the sweep deletes an OTP whose session is durable, or whose session was deleted on purpose", async () => {
    for (const deleted of [false, true]) {
      const [a, b] = [await device("alice"), await device("bob")];
      const m = (await send(a, b, "x", await b.bundle()))!;
      b.store.crashAt = "deleteOtp:before";
      await recv(b, a, m).catch(() => undefined);
      if (deleted) {
        await b.store.withLock(CONV, () => b.store.deleteSession(a.self.deviceId, CONV));
        expect(await b.store.getSession(a.self.deviceId, CONV)).toBeNull();
      }
      await b.store.sweepTombstones();
      expect(await b.store.getOtp(m.handshake!.otpId!)).toBeUndefined();
    }
  });

  it("L3: an old deletion marker does not excuse a newer missing slot", async () => {
    const [a, b] = [await device("alice"), await device("bob")];
    // An earlier session, deleted on purpose: its marker stays.
    await recv(b, a, (await send(a, b, "old", await b.bundle()))!);
    await b.store.withLock(CONV, () => b.store.deleteSession(a.self.deviceId, CONV));
    b.clock.t += 1000;
    // A new founding message; the slot write is then lost to power loss.
    const a2 = await device("alice2", b.clock);
    const fresh: Dev = { ...a2, self: a.self, pin: a.pin };
    const m = (await send({ ...fresh, store: a2.store }, b, "new", await b.bundle()))!;
    b.store.crashAt = "deleteOtp:before";
    await recv(b, a, m).catch(() => undefined);
    for (const f of [...b.mem.files.keys()]) if (f.startsWith("s-")) b.mem.files.delete(f);
    await b.store.sweepTombstones();
    expect(await b.store.getOtp(m.handshake!.otpId!)).toBeDefined();
  });

  it("the delete path flushes pending lists, removes the session, tracker and index entry", async () => {
    const [a, b] = [await device("alice"), await device("bob")];
    const m = (await send(a, b, "x", await b.bundle()))!;
    b.store.crashAt = "deleteOtp:before";
    await recv(b, a, m).catch(() => undefined);
    expect(await b.store.getOtp(m.handshake!.otpId!)).toBeDefined();
    expect(await b.store.listSessions()).toEqual([{ peer: a.self.deviceId, conv: CONV }]);
    await deleteConversationSession(b.e2ee, b.store, a.self.deviceId, CONV);
    expect(await b.store.getOtp(m.handshake!.otpId!)).toBeUndefined();
    expect(await b.store.getSession(a.self.deviceId, CONV)).toBeNull();
    expect(await b.store.listSessions()).toEqual([]);
  });

  it("files from a lost wrapping key are discarded, never half-read", async () => {
    const [a, b] = [await device("alice"), await device("bob")];
    await recv(b, a, (await send(a, b, "x", await b.bundle()))!);
    b.mem.secrets.delete("brnr.e2ee.v2.wrap");
    const reopened = await MobileKeyStore.open(b.mem.fileApi, b.mem.secretApi, rand);
    expect(await reopened.getSession(a.self.deviceId, CONV)).toBeNull();
    expect(b.mem.files.size).toBe(0); // the sentinel waits for markContainerReady
  });

  it("M1: a keychain without the container sentinel (reinstall, restore) starts a fresh container", async () => {
    const [a, b] = [await device("alice"), await device("bob")];
    await recv(b, a, (await send(a, b, "x", await b.bundle()))!);
    const again = await MobileKeyStore.open(b.mem.fileApi, b.mem.secretApi, rand);
    expect(again.fresh).toBe(false);
    for (const f of [...b.mem.files.keys()]) b.mem.files.delete(f); // files gone, keychain kept
    const restored = await MobileKeyStore.open(b.mem.fileApi, b.mem.secretApi, rand);
    expect(restored.fresh).toBe(true);
    // Not marked ready (as if the wipe crashed): still fresh on the next launch.
    expect((await MobileKeyStore.open(b.mem.fileApi, b.mem.secretApi, rand)).fresh).toBe(true);
  });

  it("deleting an SPK drops its replay set", async () => {
    const [a, b] = [await device("alice"), await device("bob")];
    const m = (await send(a, b, "x", await b.bundle()))!;
    await recv(b, a, m);
    await b.store.deleteSpk(m.handshake!.spkId);
    expect(await b.store.hasAcceptedHandshake(m.handshake!.spkId, b.e2ee.handshakeDigest(m.handshake!))).toBe(false);
  });
});

describe("pinned peer key (SPEC §19.4, F-4)", () => {
  it("a handshake whose initiatorBoxPk differs from the pin → E2EE_IDENTITY_MISMATCH, nothing stored", async () => {
    const [a, b, mallory] = [await device("alice"), await device("bob"), await device("mallory")];
    const forger: Dev = { ...mallory, self: mallory.e2ee.generateDeviceIdentity(a.self.deviceId) };
    const m = (await send(forger, b, "i am alice", await b.bundle()))!;
    expect(await recv(b, a, m)).toEqual({ ok: false, code: "E2EE_IDENTITY_MISMATCH", recovery: false });
    expect(await stateOf(b, a)).toBeNull();
    expect(await b.store.getOtp(m.handshake!.otpId!)).toBeDefined();
  });
});

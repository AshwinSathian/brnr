// The web KeyStore against the shared BRNR flows: crash injection at the store's seams, the
// atomic session write with its prekey deletion, a failed decrypt, and an unreadable state.
import "fake-indexeddb/auto";
import { openConversation, receiveMessage, sendText, sessionStatus, type BrnrE2ee, type Founding } from "@brnr/contracts";
import { createE2ee, withSession, type MessageV3 } from "brnr-e2ee";
import { describe, expect, it } from "vitest";
import { openE2eeDb, WebKeyStore } from "./store";

type CrashPoint = "put:before" | "put:mid-tx" | "put:after";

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

type Dev = BrnrE2ee & { store: CrashingStore };

async function device(name: string): Promise<Dev> {
  const e2ee = createE2ee();
  const store = new CrashingStore(await openE2eeDb(`test-${name}-${++dbSeq}`));
  return { e2ee, store, self: e2ee.generateIdentity(`${name}-dev`) };
}

/** A creator with its prekey stored, and a joiner holding the invite (SPEC §5). */
async function pair(): Promise<{ creator: Dev; joiner: Dev; found: Founding }> {
  const [creator, joiner] = [await device("creator"), await device("joiner")];
  const { prekey, bundle, invite } = openConversation(creator.e2ee, creator.self, CONV);
  await creator.store.putPrekey(prekey);
  return { creator, joiner, found: { bundle, ...invite } };
}

const send = (from: Dev, text: string, found: Founding | null = null) => sendText(from, CONV, text, found);
const recv = (at: Dev, from: Dev, m: MessageV3) => receiveMessage(at, CONV, from.self.deviceId, m);
const noop = (d: Dev) => withSession(d.e2ee, d.store, CONV, () => Promise.resolve({ state: null, result: 0 }));

describe("web KeyStore: founding (SPEC §6, §10)", () => {
  it("the creator accepts, persists the session and deletes its prekey; replies decrypt", async () => {
    const { creator, joiner, found } = await pair();
    const m = (await send(joiner, "hello", found))!;
    expect(m.handshake).toBeDefined();
    expect(await recv(creator, joiner, m)).toMatchObject({ ok: true, text: "hello", control: false, accepted: true });
    expect(await creator.store.getPrekey(1)).toBeUndefined();
    expect(await recv(joiner, creator, (await send(creator, "reply"))!)).toMatchObject({ ok: true, text: "reply", accepted: false });
  });

  it("with no session and no founding, sendText returns null and stores nothing", async () => {
    const { creator } = await pair();
    expect(await send(creator, "too early")).toBeNull();
    expect(await creator.store.getSession(CONV)).toBeNull();
  });
});

describe("web KeyStore crash injection", () => {
  const points: CrashPoint[] = ["put:before", "put:mid-tx", "put:after"];
  for (const point of points)
    it(`crash at ${point}: the session and its prekey deletion land together, and the next call repairs`, async () => {
      const { creator, joiner, found } = await pair();
      const m = (await send(joiner, "founding", found))!;
      creator.store.crashAt = point;
      const first = await recv(creator, joiner, m).then(
        (r) => r,
        (e: unknown) => e,
      );
      const persisted = (await creator.store.getSession(CONV)) !== null;
      const prekeyKept = (await creator.store.getPrekey(1)) !== undefined;
      // One transaction: never a session with its prekey still there, never a prekey gone with no session.
      expect(prekeyKept).toBe(!persisted);
      if (point === "put:after") expect(persisted).toBe(true);
      else expect(persisted).toBe(false);
      if (first instanceof Crash) {
        if (!persisted) expect(await recv(creator, joiner, m)).toMatchObject({ ok: true, text: "founding", accepted: true });
      } else expect(first).toMatchObject({ ok: true, text: "founding" });
      await noop(creator);
      expect(await creator.store.getPrekey(1)).toBeUndefined();
      expect(await recv(creator, joiner, (await send(joiner, "after"))!)).toMatchObject({ ok: true, text: "after" });
    });

  it("an encrypt result is never returned when its state didn't commit", async () => {
    const { joiner, found } = await pair();
    joiner.store.crashAt = "put:mid-tx";
    await expect(send(joiner, "x", found)).rejects.toBeInstanceOf(Crash);
    expect(await joiner.store.getSession(CONV)).toBeNull();
  });

  it("a version mismatch aborts the whole transaction, prekey deletion included", async () => {
    const { creator } = await pair();
    await expect(creator.store.putSession(CONV, "{}", 7, { deletePrekeyIds: [1] })).rejects.toThrow("version mismatch");
    expect(await creator.store.getSession(CONV)).toBeNull();
    expect(await creator.store.getPrekey(1)).toBeDefined();
  });

  it("deleteSession checks the version", async () => {
    const { creator } = await pair();
    const v = await creator.store.putSession(CONV, "{}", null);
    await expect(creator.store.deleteSession(CONV, v + 1)).rejects.toThrow("version mismatch");
    expect(await creator.store.getSession(CONV)).not.toBeNull();
    await creator.store.deleteSession(CONV, v);
    expect(await creator.store.getSession(CONV)).toBeNull();
  });
});

describe("a failed decrypt (SPEC §8)", () => {
  it("drops only that message: the stored session is untouched and the next message decrypts", async () => {
    const { creator, joiner, found } = await pair();
    await recv(creator, joiner, (await send(joiner, "1", found))!);
    await recv(joiner, creator, (await send(creator, "2"))!);
    const before = await creator.store.getSession(CONV);
    const m = (await send(joiner, "3"))!;
    const tampered = { ...m, ciphertext: (m.ciphertext.startsWith("A") ? "B" : "A") + m.ciphertext.slice(1) };
    expect(await recv(creator, joiner, tampered)).toEqual({ ok: false, code: "E2EE_DECRYPT_FAILED" });
    expect(await creator.store.getSession(CONV)).toEqual(before);
    expect(await recv(creator, joiner, (await send(joiner, "4"))!)).toMatchObject({ ok: true, text: "4" });
  });

  it("an unreadable stored state is reported, not deleted, and nothing re-founds", async () => {
    const { creator, joiner, found } = await pair();
    await creator.store.putSession(CONV, '{"v":2}', null);
    expect(await sessionStatus(creator, CONV)).toBe("lost");
    const m = (await send(joiner, "x", found))!;
    expect(await recv(creator, joiner, m)).toEqual({ ok: false, code: "E2EE_INVALID_STATE" });
    expect((await creator.store.getSession(CONV))?.serialized).toBe('{"v":2}');
    expect(await creator.store.getPrekey(1)).toBeDefined();
  });
});

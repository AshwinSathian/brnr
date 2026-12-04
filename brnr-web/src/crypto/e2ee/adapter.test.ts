// The web adapter (index.ts) as Bob, against Alice built directly on brnr-e2ee.
import "fake-indexeddb/auto";
import { createE2ee, SUITES, type DeviceBundleV2, type DeviceIdentityKeyPair, type MessageV2, type SessionState } from "brnr-e2ee";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  chatDbName,
  closeSeat,
  decryptIncoming,
  endSeat,
  encryptOutgoing,
  ensureSeat,
  forgetChat,
  getDeviceId,
  getPin,
  getSeat,
  helloBundle,
  listSeats,
  loadLocal,
  markPinVerified,
  markSeatClaimed,
  observePeerBundle,
  pinVerified,
  safetyQr,
  verifySafetyScan,
  prekeyPublishPayload,
  resetForTests,
  saveLocal,
  sweepEndedChats,
} from "./index";

const dbNames = async () => (await indexedDB.databases()).map((d) => d.name);
/** Another tab's connection to the chat's database; `polite` closes on versionchange. */
function otherTab(name: string, polite: boolean): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(name);
    r.onsuccess = () => {
      if (polite) r.result.onversionchange = () => r.result.close();
      resolve(r.result);
    };
    r.onerror = () => reject(r.error ?? new Error("open failed"));
  });
}

const CHAT = "a1b2c3d4e5f6";
const ALICE_PID = "aliceParticipant01";
const lib = createE2ee();
const OTHER = "zzzzzzzzzzzz";

function deleteDb(name: string): Promise<void> {
  return new Promise((r) => {
    const q = indexedDB.deleteDatabase(name);
    q.onsuccess = q.onerror = q.onblocked = () => r();
  });
}
const isPeerBlocked = async (chat: string) => (await getPin(chat))?.status === "blocked";
const hasPeerPin = async (chat: string) => (await getPin(chat)) !== null;

/** Alice: a peer device on the bare library. */
function peer(deviceId = "alice-dev") {
  const self = lib.generateDeviceIdentity(deviceId);
  const spk = lib.generateSignedPrekey(self, 1);
  const bundle = lib.buildDeviceBundle({ device: self, spk });
  let state: SessionState | null = null;
  const ad = { conversationId: CHAT, senderDeviceId: self.deviceId, suite: "x25519-xchacha20poly1305-sha256-v2" as const, v: 2 as const };
  return {
    self,
    bundle,
    send(to: DeviceBundleV2, text: string, as: DeviceIdentityKeyPair = self): MessageV2 {
      state ??= lib.initiateSession({ conversationId: CHAT, self: as, peerBundle: to });
      const r = lib.encrypt({ state, plaintext: new TextEncoder().encode(text), ad: { ...ad, senderDeviceId: as.deviceId, recipientDeviceId: to.deviceId } });
      state = r.state;
      return r.message;
    },
  };
}

/** Bob's bundle as the server serves it: exactly what Bob published, with no OTP. */
async function bobBundle(): Promise<DeviceBundleV2> {
  return (await prekeyPublishPayload(CHAT, "bobParticipant0001")).bundle;
}

beforeEach(async () => {
  await resetForTests();
  for (const { name } of await indexedDB.databases()) if (name) await deleteDb(name);
  await ensureSeat(CHAT);
});
afterEach(() => resetForTests());

describe("web adapter", () => {
  it("decrypts a founding message from the pinned peer", async () => {
    const alice = peer();
    expect(await observePeerBundle(CHAT, ALICE_PID, alice.bundle)).toEqual({ verified: true, blocked: false });
    const m = alice.send(await bobBundle(), "hello bob");
    // 3-DH: there is no OTP pool, so no founding message names one.
    expect(m.handshake!.otpId).toBeUndefined();
    expect(await decryptIncoming(CHAT, alice.self.deviceId, lib.canonicalJson(m))).toMatchObject({ kind: "text", text: "hello bob" });
    // And the reply rides the session the 3-DH handshake founded.
    const reply = lib.parseMessage((await encryptOutgoing(CHAT, "hi alice"))!);
    expect(reply.handshake).toBeUndefined();
  });

  it("F-4: a handshake whose initiatorBoxPk differs from the pin → E2EE_IDENTITY_MISMATCH", async () => {
    const alice = peer();
    await observePeerBundle(CHAT, ALICE_PID, alice.bundle);
    // Mallory uses Alice's deviceId and AD but her own box key.
    const mallory = peer(alice.self.deviceId);
    const m = mallory.send(await bobBundle(), "it's alice, honest");
    expect(m.handshake!.initiatorBoxPk).not.toBe(alice.self.boxPk);
    expect(await decryptIncoming(CHAT, alice.self.deviceId, lib.canonicalJson(m))).toMatchObject({
      kind: "failed",
      code: "E2EE_IDENTITY_MISMATCH",
    });
    // The genuine Alice still gets through afterwards.
    const ok = alice.send(await bobBundle(), "real");
    expect(await decryptIncoming(CHAT, alice.self.deviceId, lib.canonicalJson(ok))).toMatchObject({ kind: "text", text: "real" });
  });

  it("a failed decrypt drops only that message: the session stays and the next message decrypts", async () => {
    const alice = peer();
    await observePeerBundle(CHAT, ALICE_PID, alice.bundle);
    expect(await decryptIncoming(CHAT, alice.self.deviceId, lib.canonicalJson(alice.send(await bobBundle(), "1")))).toMatchObject({ kind: "text" });
    const m = alice.send(await bobBundle(), "2");
    const flip = m.ciphertext.startsWith("A") ? "B" : "A";
    const tampered = { ...m, ciphertext: flip + m.ciphertext.slice(1) };
    expect(await decryptIncoming(CHAT, alice.self.deviceId, lib.canonicalJson(tampered))).toEqual({ kind: "failed", code: "E2EE_DECRYPT_FAILED" });
    // The session is still there: a reply needs no new handshake.
    expect(lib.parseMessage((await encryptOutgoing(CHAT, "reply"))!).handshake).toBeUndefined();
    expect(await decryptIncoming(CHAT, alice.self.deviceId, lib.canonicalJson(alice.send(await bobBundle(), "3")))).toMatchObject({ kind: "text", text: "3" });
  });

  it("keeps messages from an unpinned sender pending instead of trusting the message", async () => {
    const alice = peer();
    const m = alice.send(await bobBundle(), "early");
    expect(await decryptIncoming(CHAT, alice.self.deviceId, lib.canonicalJson(m))).toEqual({ kind: "pending", reason: "no-pin" });
    await observePeerBundle(CHAT, ALICE_PID, alice.bundle);
    expect(await decryptIncoming(CHAT, alice.self.deviceId, lib.canonicalJson(m))).toMatchObject({ kind: "text", text: "early" });
  });

  it("rejects tampered bundles and blocks on a key change for good (D9)", async () => {
    const alice = peer();
    expect(await observePeerBundle(CHAT, ALICE_PID, { ...alice.bundle, spkPk: peer().bundle.spkPk })).toEqual({ verified: false });
    expect(await observePeerBundle(CHAT, ALICE_PID, alice.bundle)).toEqual({ verified: true, blocked: false });
    const rekeyed = peer(alice.self.deviceId);
    expect(await observePeerBundle(CHAT, ALICE_PID, rekeyed.bundle)).toEqual({ verified: true, blocked: true });
    expect(await isPeerBlocked(CHAT)).toBe(true);
    expect(await encryptOutgoing(CHAT, "x")).toBeNull();
    const m = rekeyed.send(await bobBundle(), "new keys");
    expect(await decryptIncoming(CHAT, alice.self.deviceId, lib.canonicalJson(m))).toEqual({ kind: "pending", reason: "blocked" });
  });

  it("D9: closing a seat spends it and drops sessions, but keeps the pin", async () => {
    const alice = peer();
    await observePeerBundle(CHAT, ALICE_PID, alice.bundle);
    await closeSeat(CHAT);
    expect(await getSeat(CHAT)).toMatchObject({ closed: true, secret: "" });
    expect(await hasPeerPin(CHAT)).toBe(true);
    expect(await observePeerBundle(CHAT, ALICE_PID, peer(alice.self.deviceId).bundle)).toEqual({ verified: true, blocked: true });
  });

  it("publishes the hello bundle: one SPK for the chat's life, never rotated, no OTP", async () => {
    vi.useFakeTimers({ now: Date.parse("2026-10-22T10:00:00.000Z"), toFake: ["Date"] });
    try {
      const hello = await helloBundle(CHAT);
      const p = await prekeyPublishPayload(CHAT, "bobParticipant0001");
      expect(p).toEqual({ v: 2, chatId: CHAT, participantId: "bobParticipant0001", bundle: hello });
      expect(p.bundle.spkId).toBe(1);
      expect(p.bundle).not.toHaveProperty("otp");
      // Past the old 7-day rotation: still the same SPK.
      vi.setSystemTime(Date.parse("2026-11-22T10:00:00.000Z"));
      expect(await helloBundle(CHAT)).toEqual(hello);
    } finally {
      vi.useRealTimers();
    }
    // Another chat has its own identity, so its own SPK (M1).
    await ensureSeat(OTHER);
    expect((await helloBundle(OTHER)).spkPk).not.toBe((await helloBundle(CHAT)).spkPk);
  });

  it("a second identity served for another participant blocks the chat (1:1 TOFU)", async () => {
    const alice = peer();
    await observePeerBundle(CHAT, ALICE_PID, alice.bundle);
    const intruder = peer("intruder-dev");
    expect(await observePeerBundle(CHAT, "someoneElse000001", intruder.bundle)).toEqual({ verified: true, blocked: true });
    expect(await hasPeerPin(CHAT)).toBe(true);
    const m = intruder.send(await bobBundle(), "hi");
    expect(await decryptIncoming(CHAT, "intruder-dev", lib.canonicalJson(m))).toEqual({ kind: "pending", reason: "blocked" });
    // Messages from the old device are not accepted either: the pin moved.
    const old = alice.send(await bobBundle(), "old");
    expect(await decryptIncoming(CHAT, alice.self.deviceId, lib.canonicalJson(old))).toEqual({ kind: "pending", reason: "no-pin" });
  });

  it("H2: pins live per chat in IndexedDB, so another tab's writes never erase them", async () => {
    const alice = peer();
    await observePeerBundle(CHAT, ALICE_PID, alice.bundle);
    await observePeerBundle(CHAT, ALICE_PID, peer(alice.self.deviceId).bundle); // key change → blocked
    await resetForTests(); // "another tab" with fresh memory
    await ensureSeat(OTHER);
    await observePeerBundle(OTHER, "otherPeer00000001", peer("other-dev").bundle);
    await forgetChat(OTHER);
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

  it("produces canonical bodies the server accepts, and hides control messages", async () => {
    const alice = peer();
    await observePeerBundle(CHAT, ALICE_PID, alice.bundle);
    const body = (await encryptOutgoing(CHAT, "hi"))!;
    expect(lib.canonicalJson(lib.parseMessage(body))).toBe(body);
    const m = lib.parseMessage(body);
    expect(m.ad).toEqual({
      conversationId: CHAT,
      senderDeviceId: await getDeviceId(CHAT),
      recipientDeviceId: alice.self.deviceId,
      suite: SUITES[0],
      v: 2,
    });
    const control = alice.send(await bobBundle(), '{"_brnrControl":"connect"}');
    expect(await decryptIncoming(CHAT, alice.self.deviceId, lib.canonicalJson(control))).toEqual({ kind: "control" });
  });
});

describe("verified safety numbers (L4)", () => {
  it("are kept on the pin, survive a re-read and the same bundle again, and a key change clears them", async () => {
    const alice = peer();
    expect(await markPinVerified(CHAT)).toBe(false); // nothing pinned yet
    await observePeerBundle(CHAT, ALICE_PID, alice.bundle);
    expect(await pinVerified(CHAT)).toBe(false);
    expect(await markPinVerified(CHAT)).toBe(true);
    expect(await pinVerified(CHAT)).toBe(true);
    await observePeerBundle(CHAT, ALICE_PID, alice.bundle);
    expect(await pinVerified(CHAT)).toBe(true);
    await observePeerBundle(CHAT, ALICE_PID, peer(alice.self.deviceId).bundle); // key change → blocked
    expect(await pinVerified(CHAT)).toBe(false);
    expect(await markPinVerified(CHAT)).toBe(false); // a blocked pin can't be verified
  });
});

describe("safety QR (L4)", () => {
  it("matches the contact's side only: never your own code, never junk", async () => {
    const alice = peer();
    await observePeerBundle(CHAT, ALICE_PID, alice.bundle);
    const mine = await safetyQr(CHAT);
    expect(mine).toMatch(/^brnr-sn:[A-Za-z0-9_-]+$/);
    const me = (await helloBundle(CHAT)) as { deviceId: string; deviceSignPk: string };
    const theirs = lib.computeSafetyNumber({
      local: { accountSignPk: alice.self.signPk, stableId: alice.self.deviceId },
      remote: { accountSignPk: me.deviceSignPk, stableId: me.deviceId },
    }).qrPayload;
    const b64u = btoa(String.fromCharCode(...theirs)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    expect(await verifySafetyScan(CHAT, `brnr-sn:${b64u}`)).toBe(true);
    expect(await verifySafetyScan(CHAT, mine!)).toBe(false);
    expect(await verifySafetyScan(CHAT, "brnr-sn:@@@")).toBe(false);
    expect(await verifySafetyScan(CHAT, "https://example.com")).toBe(false);
  });
});

describe("per-chat identity (D3)", () => {
  it("gives two chats different devices, keys and sessions", async () => {
    await ensureSeat(OTHER);
    expect(await getDeviceId(CHAT)).not.toBe(await getDeviceId(OTHER));
    const a = await helloBundle(CHAT);
    const b = await helloBundle(OTHER);
    expect(a.deviceSignPk).not.toBe(b.deviceSignPk);
    expect(a.deviceBoxPk).not.toBe(b.deviceBoxPk);
    const alice = peer();
    await observePeerBundle(CHAT, ALICE_PID, alice.bundle);
    expect(await encryptOutgoing(CHAT, "hi")).not.toBeNull();
    expect(await hasPeerPin(OTHER)).toBe(false);
    expect(await encryptOutgoing(OTHER, "hi")).toBeNull();
  });

  it("ensureSeat returns the same seat twice, even concurrently", async () => {
    const [x, y] = await Promise.all([ensureSeat(OTHER), ensureSeat(OTHER)]);
    expect(x.secret).toBe(y.secret);
    expect(x.secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(x.claimed).toBe(false);
  });

  it("forgetChat(a) deletes a and leaves b intact", async () => {
    await ensureSeat(OTHER);
    const otherDevice = await getDeviceId(OTHER);
    await observePeerBundle(OTHER, ALICE_PID, peer().bundle);
    await forgetChat(CHAT);
    expect(await getSeat(CHAT)).toBeNull();
    await resetForTests();
    expect(await getDeviceId(OTHER)).toBe(otherDevice);
    expect(await hasPeerPin(OTHER)).toBe(true);
    await expect(getDeviceId(CHAT)).rejects.toThrow("NO_CHAT_IDENTITY");
  });

  it("never keeps a chat past a day from its seat, whatever the server says", async () => {
    const seat = (await getSeat(CHAT))!;
    await markSeatClaimed(CHAT, seat.createdAt + 365 * 86_400_000);
    expect((await getSeat(CHAT))!.chatEndsAt).toBeLessThanOrEqual(seat.createdAt + 86_400_000 + 300_000);
    await markSeatClaimed(CHAT, 1);
    expect((await getSeat(CHAT))!.chatEndsAt).toBe(seat.createdAt);
  });

  it("the startup sweep leaves nothing of a chat past its end", async () => {
    await ensureSeat(OTHER);
    await observePeerBundle(CHAT, ALICE_PID, peer().bundle);
    const end = (await getSeat(CHAT))!.chatEndsAt;
    await sweepEndedChats(end - 1);
    expect((await listSeats()).map((s) => s.chatId).sort()).toEqual([CHAT, OTHER]);
    await sweepEndedChats((await getSeat(OTHER))!.chatEndsAt + 1);
    expect(await listSeats()).toEqual([]);
    await resetForTests();
    await expect(getDeviceId(CHAT)).rejects.toThrow("NO_CHAT_IDENTITY");
  });

  it("COR-5: forgetChat waits for other tabs to close, and only then deletes the seat", async () => {
    await getDeviceId(CHAT);
    const name = chatDbName((await getSeat(CHAT))!);
    await otherTab(name, true);
    await forgetChat(CHAT);
    expect(await dbNames()).not.toContain(name);
    expect(await getSeat(CHAT)).toBeNull();
  });

  it("COR-5: a tab that won't close makes forgetChat fail; the seat stays marked for the sweep", async () => {
    const name = chatDbName((await getSeat(CHAT))!);
    const stubborn = await otherTab(name, false);
    await expect(forgetChat(CHAT)).rejects.toThrow("FORGET_BLOCKED");
    expect(await getSeat(CHAT)).toMatchObject({ forgotten: true });
    stubborn.close();
    await sweepEndedChats();
    expect(await getSeat(CHAT)).toBeNull();
    expect(await dbNames()).not.toContain(name);
  }, 10_000);

  it("COR-5: a read after forgetChat never recreates the chat's database", async () => {
    const name = chatDbName((await getSeat(CHAT))!);
    await forgetChat(CHAT);
    await expect(getPin(CHAT)).rejects.toThrow("NO_CHAT_IDENTITY");
    expect(await dbNames()).not.toContain(name);
  });

  it("ZSEC-2: no database name contains the code; each chat's is its own", async () => {
    await ensureSeat(OTHER);
    await getDeviceId(CHAT);
    const names = await dbNames();
    expect(names.filter((n) => n?.includes(CHAT) || n?.includes(OTHER))).toEqual([]);
    expect(names).toContain(chatDbName((await getSeat(CHAT))!));
    expect(chatDbName((await getSeat(CHAT))!)).not.toBe(chatDbName((await getSeat(OTHER))!));
  });

  it("ZCOR-1: a refused rejoin ends the seat: secret gone, refusal kept, keys and pin kept, no reclaim", async () => {
    await observePeerBundle(CHAT, ALICE_PID, peer().bundle);
    const refusal = { kind: "ended", reason: "absent", by: null } as const;
    await endSeat(CHAT, refusal);
    expect(await getSeat(CHAT)).toMatchObject({ secret: "", ended: refusal });
    expect(await hasPeerPin(CHAT)).toBe(true);
    await markSeatClaimed(CHAT, Date.now() + 1_000);
    expect((await getSeat(CHAT))!.claimed).toBe(false);
    // The sweep still removes it at its end.
    await sweepEndedChats((await getSeat(CHAT))!.chatEndsAt + 1);
    expect(await getSeat(CHAT)).toBeNull();
  });

  it("ZCOR-7: the sweep leaves a chat a tab holds open to that tab, but still caps it at two local days", async () => {
    const seat = (await getSeat(CHAT))!;
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let got!: () => void;
    const has = new Promise<void>((r) => (got = r));
    void navigator.locks.request(`brnr-seat:${CHAT}`, () => (got(), held));
    await has;
    await sweepEndedChats(seat.chatEndsAt + 1);
    expect(await getSeat(CHAT)).not.toBeNull();
    await sweepEndedChats(seat.createdAt + 2 * 86_400_000);
    expect(await getSeat(CHAT)).toBeNull();
    release();
  });

  it("COR-8: the sweep judges chatEndsAt on server time from the last hello", async () => {
    const end = (await getSeat(CHAT))!.chatEndsAt;
    // This clock runs a minute fast: server time is a minute behind it.
    await markSeatClaimed(CHAT, end, -60_000);
    await sweepEndedChats(end + 30_000);
    expect(await getSeat(CHAT)).not.toBeNull();
    await sweepEndedChats(end + 61_000);
    expect(await getSeat(CHAT)).toBeNull();
  });

  it("a server skew can't keep a chat past two local days", async () => {
    const seat = (await getSeat(CHAT))!;
    await markSeatClaimed(CHAT, seat.chatEndsAt, -10 * 365 * 86_400_000);
    await sweepEndedChats(seat.createdAt + 2 * 86_400_000);
    expect(await getSeat(CHAT)).toBeNull();
  });

  it("the one-day cap is on server time: a slow clock doesn't sweep a live chat early", async () => {
    const seat = (await getSeat(CHAT))!;
    const hour = 3_600_000;
    // This clock runs an hour behind the server; the chat really ends a day after creation.
    await markSeatClaimed(CHAT, seat.createdAt + hour + 86_400_000, hour);
    await sweepEndedChats(seat.createdAt + 86_400_000 - hour / 2);
    expect(await getSeat(CHAT)).not.toBeNull();
  });

  it("COR-11: a claim racing closeSeat never brings the secret back", async () => {
    const end = (await getSeat(CHAT))!.chatEndsAt;
    await Promise.all([markSeatClaimed(CHAT, end - 1000), closeSeat(CHAT)]);
    expect(await getSeat(CHAT)).toMatchObject({ closed: true, secret: "" });
  });

  it("COR-10: hidden and burned ids live in the chat's database and go with it", async () => {
    expect(await loadLocal(CHAT)).toEqual({ hidden: [], burns: [] });
    await saveLocal(CHAT, { hidden: ["m1", "c1"], burns: ["m2"] });
    await resetForTests();
    expect(await loadLocal(CHAT)).toEqual({ hidden: ["m1", "c1"], burns: ["m2"], deletes: [] });
    await forgetChat(CHAT);
    await expect(loadLocal(CHAT)).rejects.toThrow("NO_CHAT_IDENTITY");
  });
});

// The web adapter (index.ts) as one side of a chat, against the other side built directly on
// brnr-e2ee: the creator (responder) and the joiner (initiator) in turn.
import "fake-indexeddb/auto";
import { CONTROL_CONNECT, type Founding } from "@brnr/contracts";
import { createE2ee, E2eeError, type Bundle, type DeviceIdentity, type Invite, type SessionState } from "brnr-e2ee";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WebKeyStore } from "./store";
import {
  buildDisclosures,
  chatDbName,
  creatorInvite,
  decryptIncoming,
  encryptOutgoing,
  endSeat,
  ensureSeat,
  forgetChat,
  getDeviceId,
  getSeat,
  helloDevice,
  isVerified,
  keyStatus,
  listSeats,
  loadLocal,
  markSeatClaimed,
  markVerified,
  newSeatMaterial,
  peerSafetyGroups,
  resetForTests,
  safetyQr,
  saveLocal,
  saveSeat,
  sweepEndedChats,
  verifySafetyScan,
} from "./index";

const dbNames = async () => (await indexedDB.databases()).map((d) => d.name);
/** Another tab's connection to a database; `polite` closes on versionchange. */
function otherTab(name: string, polite: boolean): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(name);
    r.onupgradeneeded = () => {
      for (const s of ["kv", "sessions", "prekeys"]) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s);
    };
    r.onsuccess = () => {
      if (polite) r.result.onversionchange = () => r.result.close();
      resolve(r.result);
    };
    r.onerror = () => reject(r.error ?? new Error("open failed"));
  });
}
function deleteDb(name: string): Promise<void> {
  return new Promise((r) => {
    const q = indexedDB.deleteDatabase(name);
    q.onsuccess = q.onerror = q.onblocked = () => r();
  });
}
/** What the chat's database holds under a kv key, read like another tab would. */
async function kvValue(chatId: string, key: string): Promise<unknown> {
  const db = await otherTab(chatDbName((await getSeat(chatId))!), true);
  try {
    return await new Promise((resolve, reject) => {
      const q = db.transaction("kv").objectStore("kv").get(key);
      q.onsuccess = () => resolve(q.result);
      q.onerror = () => reject(q.error ?? new Error("read failed"));
    });
  } finally {
    db.close();
  }
}

const CHAT = "a1b2c3d4e5f6";
const OTHER = "zzzzzzzzzzzz";
const lib = createE2ee();
const enc = new TextEncoder();
const dec = new TextDecoder();
const b64u = (u: Uint8Array) => btoa(String.fromCharCode(...u)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
/** A well-formed 32-byte base64url value that is nobody's commitment or psk. */
const WRONG = b64u(new Uint8Array(32).fill(7));

/** A chat this browser created: identity and prekey stored, as createChat leaves it. */
async function createdHere(chatId = CHAT) {
  const { identity, secret } = newSeatMaterial();
  await saveSeat(chatId, identity, secret, { chatEndsAt: Date.now() + 86_400_000, claimed: true, creator: true });
}

/** The joiner on the bare library: founds from the bundle and invite, then talks on its state. */
function joinerPeer(chatId = CHAT, self: DeviceIdentity = lib.generateIdentity(crypto.randomUUID())) {
  let state: SessionState | null = null;
  return {
    self,
    found(bundle: Bundle, invite: Invite) {
      state = lib.initiateSession({ conversationId: chatId, self, peerBundle: bundle, ...invite });
    },
    get state() {
      return state;
    },
    send(text: string): string {
      const peer = lib.inspectSession(state!).peerDeviceId;
      const r = lib.encrypt({ state: state!, plaintext: enc.encode(text), ad: { conversationId: chatId, senderDeviceId: self.deviceId, recipientDeviceId: peer } });
      state = r.state;
      return lib.canonicalJson(r.message);
    },
    recv(body: string, from: string): string {
      const r = lib.decrypt({ state: state!, message: lib.parseMessage(body), expectedAd: { conversationId: chatId, senderDeviceId: from, recipientDeviceId: self.deviceId } });
      state = r.state;
      return dec.decode(r.plaintext);
    },
  };
}

/** The creator on the bare library: a prekey, its bundle and the invite; accepts the founding. */
function creatorPeer(chatId = CHAT) {
  const self = lib.generateIdentity(crypto.randomUUID());
  const prekey = lib.generatePrekey({ conversationId: chatId, prekeyId: 1 });
  const bundle = lib.buildBundle({ device: self, prekey });
  const invite = lib.createInvite({ conversationId: chatId, bundle, prekey });
  let state: SessionState | null = null;
  return {
    self,
    bundle,
    invite,
    get state() {
      return state;
    },
    recv(body: string, from: string): string {
      const message = lib.parseMessage(body);
      const s = state ?? lib.acceptSession({ conversationId: chatId, self, message, lookupPrekey: (id) => (id === 1 ? prekey : undefined) });
      const r = lib.decrypt({ state: s, message, expectedAd: { conversationId: chatId, senderDeviceId: from, recipientDeviceId: self.deviceId } });
      state = r.state;
      return dec.decode(r.plaintext);
    },
    send(text: string, to: string): string {
      const r = lib.encrypt({ state: state!, plaintext: enc.encode(text), ad: { conversationId: chatId, senderDeviceId: self.deviceId, recipientDeviceId: to } });
      state = r.state;
      return lib.canonicalJson(r.message);
    },
  };
}

beforeEach(async () => {
  await resetForTests();
  for (const { name } of await indexedDB.databases()) if (name) await deleteDb(name);
});
afterEach(() => resetForTests());

describe("the adapter as creator (responder)", () => {
  it("create → invite → found → accept → connect both ways", async () => {
    await createdHere();
    const link = (await creatorInvite(CHAT))!;
    expect(lib.verifyBundle({ conversationId: CHAT, bundle: link.bundle, commitment: link.invite.commitment })).toBe(true);
    expect(link.bundle.deviceId).toBe(await getDeviceId(CHAT));
    expect(await keyStatus(CHAT)).toBe("waiting");
    // Nothing to send on before the founding.
    expect(await encryptOutgoing(CHAT, "too early")).toBeNull();

    const joiner = joinerPeer();
    joiner.found(link.bundle, link.invite);
    const outcome = await decryptIncoming(CHAT, joiner.self.deviceId, joiner.send(CONTROL_CONNECT));
    expect(outcome).toEqual({ kind: "control", accepted: true, text: CONTROL_CONNECT });
    expect(await keyStatus(CHAT)).toBe("ready");
    // The prekey was consumed: the link can't be rebuilt.
    await resetForTests();
    expect(await creatorInvite(CHAT)).toBeNull();

    const reply = (await encryptOutgoing(CHAT, CONTROL_CONNECT))!;
    expect(joiner.recv(reply, link.bundle.deviceId)).toBe(CONTROL_CONNECT);
    expect(lib.inspectSession(joiner.state!).pending).toBeNull();
    expect(joiner.recv((await encryptOutgoing(CHAT, "hi"))!, link.bundle.deviceId)).toBe("hi");
    expect(await decryptIncoming(CHAT, joiner.self.deviceId, joiner.send("hey"))).toMatchObject({ kind: "text", text: "hey", accepted: false });
  });

  it("a key check that straddles the accept never reads the chat as lost (reconnect: sync accepts while boot checks keys)", async () => {
    await createdHere();
    const link = (await creatorInvite(CHAT))!;
    const joiner = joinerPeer();
    joiner.found(link.bundle, link.invite);
    const founding = joiner.send(CONTROL_CONNECT);
    // A slow tab: the check reads "no session", then the accept stores one and consumes the
    // prekey, then the check reads on. Its view must still be one moment, not two.
    // Let the accept commit right after keyStatus's first store read, whichever read that is.
    let accept: Promise<unknown> | null = null;
    const straddle = <K extends "getSession" | "snapshot">(name: K) => {
      const real = WebKeyStore.prototype[name] as (...a: unknown[]) => Promise<unknown>;
      return vi.spyOn(WebKeyStore.prototype, name).mockImplementation(async function (this: WebKeyStore, ...a: unknown[]) {
        const r = await real.apply(this, a);
        if (accept) return r; // the accept's own reads pass straight through
        accept = decryptIncoming(CHAT, joiner.self.deviceId, founding);
        await accept;
        return r;
      } as never);
    };
    const spies = [straddle("getSession"), straddle("snapshot")];
    let status: string;
    try {
      status = await keyStatus(CHAT);
      await (accept as Promise<unknown> | null);
    } finally {
      spies.forEach((s) => s.mockRestore());
    }
    expect(status).not.toBe("lost");
    expect(await keyStatus(CHAT)).toBe("ready");
  });

  it("a wrong psk is dropped: the prekey stays, no state is stored, and a valid founding is still accepted", async () => {
    await createdHere();
    const link = (await creatorInvite(CHAT))!;
    const identity = lib.generateIdentity(crypto.randomUUID());
    const forger = joinerPeer(CHAT, identity);
    forger.found(link.bundle, { commitment: link.invite.commitment, psk: WRONG });
    expect(await decryptIncoming(CHAT, identity.deviceId, forger.send(CONTROL_CONNECT))).toEqual({ kind: "failed", code: "E2EE_DECRYPT_FAILED" });
    expect(await keyStatus(CHAT)).toBe("waiting");
    await resetForTests();
    expect(await creatorInvite(CHAT)).not.toBeNull();
    // The same joiner material, founding again with the real invite.
    const joiner = joinerPeer(CHAT, identity);
    joiner.found(link.bundle, link.invite);
    expect(await decryptIncoming(CHAT, identity.deviceId, joiner.send(CONTROL_CONNECT))).toEqual({ kind: "control", accepted: true, text: CONTROL_CONNECT });
  });

  it("a failed decrypt drops only that message: the session stays and the next message decrypts", async () => {
    await createdHere();
    const link = (await creatorInvite(CHAT))!;
    const joiner = joinerPeer();
    joiner.found(link.bundle, link.invite);
    await decryptIncoming(CHAT, joiner.self.deviceId, joiner.send(CONTROL_CONNECT));
    const m = lib.parseMessage(joiner.send("tampered"));
    const bad = lib.canonicalJson({ ...m, ciphertext: (m.ciphertext.startsWith("A") ? "B" : "A") + m.ciphertext.slice(1) });
    expect(await decryptIncoming(CHAT, joiner.self.deviceId, bad)).toEqual({ kind: "failed", code: "E2EE_DECRYPT_FAILED" });
    expect(await decryptIncoming(CHAT, joiner.self.deviceId, "{not json")).toMatchObject({ kind: "failed" });
    expect(await decryptIncoming(CHAT, joiner.self.deviceId, joiner.send("next"))).toMatchObject({ kind: "text", text: "next" });
    // Another sender than the session's peer never decrypts.
    expect(await decryptIncoming(CHAT, "someone-else-0000", joiner.send("spoofed"))).toMatchObject({ kind: "failed" });
  });

  it("produces canonical bodies, and its report disclosures verify", async () => {
    await createdHere();
    const link = (await creatorInvite(CHAT))!;
    const joiner = joinerPeer();
    joiner.found(link.bundle, link.invite);
    await decryptIncoming(CHAT, joiner.self.deviceId, joiner.send(CONTROL_CONNECT));
    const body = (await encryptOutgoing(CHAT, "x"))!;
    expect(lib.canonicalJson(lib.parseMessage(body))).toBe(body);
    const got = await decryptIncoming(CHAT, joiner.self.deviceId, joiner.send("report me"));
    if (got.kind !== "text") throw new Error(`expected text, got ${got.kind}`);
    const [item] = buildDisclosures([{ envelopeId: "env-1", message: got.message, messageKey: got.messageKey, plaintext: got.text }]);
    expect(lib.verifyReportDisclosureItem(item!)).toBe(true);
    expect(lib.verifyReportDisclosureItem({ ...item!, plaintext: "something else" })).toBe(false);
  });

  it("safety numbers are equal on both sides; the QR verifies the contact's side, never our own", async () => {
    await createdHere();
    expect(await peerSafetyGroups(CHAT)).toBeNull();
    expect(await markVerified(CHAT)).toBe(false);
    const link = (await creatorInvite(CHAT))!;
    const joiner = joinerPeer();
    joiner.found(link.bundle, link.invite);
    await decryptIncoming(CHAT, joiner.self.deviceId, joiner.send(CONTROL_CONNECT));
    const theirs = lib.safetyNumber(joiner.state!);
    expect(await peerSafetyGroups(CHAT)).toEqual(theirs.groups);
    expect(await verifySafetyScan(CHAT, `brnr-sn:${b64u(theirs.qrPayload)}`)).toBe(true);
    expect(await verifySafetyScan(CHAT, (await safetyQr(CHAT))!)).toBe(false);
    expect(await verifySafetyScan(CHAT, "brnr-sn:junk")).toBe(false);
    expect(await verifySafetyScan(CHAT, b64u(theirs.qrPayload))).toBe(false);
    expect(await isVerified(CHAT)).toBe(false);
    expect(await markVerified(CHAT)).toBe(true);
    await resetForTests();
    expect(await isVerified(CHAT)).toBe(true);
  });

  it("with neither session nor prekey, the chat is lost here", async () => {
    await createdHere();
    const db = await otherTab(chatDbName((await getSeat(CHAT))!), true);
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("prekeys", "readwrite");
      tx.objectStore("prekeys").clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("clear failed"));
    });
    db.close();
    expect(await keyStatus(CHAT)).toBe("lost");
  });
});

describe("the adapter as joiner (initiator)", () => {
  it("join → found → accepted → connect both ways; the invite is deleted after founding", async () => {
    const creator = creatorPeer();
    const found: Founding = { bundle: creator.bundle, ...creator.invite };
    await ensureSeat(CHAT, found);
    expect(await kvValue(CHAT, "pending")).toEqual(found);
    expect(await keyStatus(CHAT)).toBe("waiting");
    const me = await getDeviceId(CHAT);
    const device = await helloDevice(CHAT);
    expect(device.deviceId).toBe(me);
    expect(device.boxPk).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const connect = (await encryptOutgoing(CHAT, CONTROL_CONNECT))!;
    expect(lib.parseMessage(connect).handshake).toBeDefined();
    expect(await kvValue(CHAT, "pending")).toBeUndefined();
    expect(await keyStatus(CHAT)).toBe("connecting");
    expect(creator.recv(connect, me)).toBe(CONTROL_CONNECT);

    // Resent before the creator's answer: a fresh encrypt that still carries the founding.
    const again = (await encryptOutgoing(CHAT, CONTROL_CONNECT))!;
    expect(lib.parseMessage(again).handshake).toEqual(lib.parseMessage(connect).handshake);
    expect(creator.recv(again, me)).toBe(CONTROL_CONNECT);

    expect(await decryptIncoming(CHAT, creator.self.deviceId, creator.send(CONTROL_CONNECT, me))).toEqual({ kind: "control", accepted: false, text: CONTROL_CONNECT });
    expect(await keyStatus(CHAT)).toBe("ready");
    expect(lib.parseMessage((await encryptOutgoing(CHAT, "hello"))!).handshake).toBeUndefined();
    expect(await decryptIncoming(CHAT, creator.self.deviceId, creator.send("hi back", me))).toMatchObject({ kind: "text", text: "hi back" });
    expect(await peerSafetyGroups(CHAT)).toEqual(lib.safetyNumber(creator.state!).groups);
  });

  it("a wrong commitment is refused by the library (IDENTITY_MISMATCH) and nothing is sent or stored", async () => {
    const creator = creatorPeer();
    const found: Founding = { bundle: creator.bundle, commitment: WRONG, psk: creator.invite.psk };
    const self = lib.generateIdentity("probe-device");
    expect(() => lib.initiateSession({ conversationId: CHAT, self, peerBundle: found.bundle, commitment: found.commitment, psk: found.psk })).toThrow(
      expect.objectContaining({ code: "E2EE_IDENTITY_MISMATCH" }) as E2eeError,
    );
    await ensureSeat(CHAT, found);
    expect(await encryptOutgoing(CHAT, CONTROL_CONNECT)).toBeNull();
    expect(await keyStatus(CHAT)).toBe("waiting");
    expect(await peerSafetyGroups(CHAT)).toBeNull();
  });

  it("a crash between founding and deleting the invite: the next status check deletes it", async () => {
    const creator = creatorPeer();
    const found: Founding = { bundle: creator.bundle, ...creator.invite };
    await ensureSeat(CHAT, found);
    await encryptOutgoing(CHAT, CONTROL_CONNECT);
    const db = await otherTab(chatDbName((await getSeat(CHAT))!), true);
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("kv", "readwrite");
      tx.objectStore("kv").put(found, "pending");
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("put failed"));
    });
    db.close();
    expect(await keyStatus(CHAT)).toBe("connecting");
    expect(await kvValue(CHAT, "pending")).toBeUndefined();
  });

  it("a seat with neither session nor invite is lost", async () => {
    const { identity, secret } = newSeatMaterial();
    await saveSeat(CHAT, identity, secret, { chatEndsAt: Date.now() + 86_400_000, claimed: true, creator: false });
    expect(await keyStatus(CHAT)).toBe("lost");
    expect(await encryptOutgoing(CHAT, "x")).toBeNull();
  });

  it("a stored state that doesn't parse is lost, and its messages are not decrypted", async () => {
    const creator = creatorPeer();
    await ensureSeat(CHAT, { bundle: creator.bundle, ...creator.invite });
    const db = await otherTab(chatDbName((await getSeat(CHAT))!), true);
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("sessions", "readwrite");
      tx.objectStore("sessions").put({ serialized: '{"v":2}', version: 1 }, CHAT);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("put failed"));
    });
    db.close();
    expect(await keyStatus(CHAT)).toBe("lost");
    const other = joinerPeer();
    const c2 = creatorPeer();
    other.found(c2.bundle, c2.invite);
    expect(await decryptIncoming(CHAT, creator.self.deviceId, other.send("x"))).toEqual({ kind: "lost" });
  });
});

describe("per-chat identity (D3)", () => {
  it("gives two chats different devices and keys", async () => {
    await createdHere(CHAT);
    await createdHere(OTHER);
    const [a, b] = [await helloDevice(CHAT), await helloDevice(OTHER)];
    expect(a.deviceId).not.toBe(b.deviceId);
    expect(a.boxPk).not.toBe(b.boxPk);
    expect((await creatorInvite(CHAT))!.invite.psk).not.toBe((await creatorInvite(OTHER))!.invite.psk);
  });

  it("ensureSeat returns the same seat twice, even concurrently", async () => {
    const c = creatorPeer(OTHER);
    const found = { bundle: c.bundle, ...c.invite };
    const [x, y] = await Promise.all([ensureSeat(OTHER, found), ensureSeat(OTHER, found)]);
    expect(x.secret).toBe(y.secret);
    expect(x.secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(x).toMatchObject({ claimed: false, creator: false });
  });

  it("forgetChat(a) deletes a and leaves b intact", async () => {
    await createdHere(CHAT);
    await createdHere(OTHER);
    const otherDevice = await getDeviceId(OTHER);
    await forgetChat(CHAT);
    expect(await getSeat(CHAT)).toBeNull();
    await resetForTests();
    expect(await getDeviceId(OTHER)).toBe(otherDevice);
    expect(await creatorInvite(OTHER)).not.toBeNull();
    await expect(getDeviceId(CHAT)).rejects.toThrow("NO_CHAT_IDENTITY");
  });

  it("never keeps a chat past a day from its seat, whatever the server says", async () => {
    await createdHere();
    const seat = (await getSeat(CHAT))!;
    await markSeatClaimed(CHAT, seat.createdAt + 365 * 86_400_000);
    expect((await getSeat(CHAT))!.chatEndsAt).toBeLessThanOrEqual(seat.createdAt + 86_400_000 + 300_000);
    await markSeatClaimed(CHAT, 1);
    expect((await getSeat(CHAT))!.chatEndsAt).toBe(seat.createdAt);
  });

  it("the startup sweep leaves nothing of a chat past its end", async () => {
    await createdHere(CHAT);
    await createdHere(OTHER);
    const end = (await getSeat(CHAT))!.chatEndsAt;
    await sweepEndedChats(end - 1);
    expect((await listSeats()).map((s) => s.chatId).sort()).toEqual([CHAT, OTHER]);
    await sweepEndedChats((await getSeat(OTHER))!.chatEndsAt + 1);
    expect(await listSeats()).toEqual([]);
    await resetForTests();
    await expect(getDeviceId(CHAT)).rejects.toThrow("NO_CHAT_IDENTITY");
  });

  it("launch sweep deletes old databases only", async () => {
    await createdHere(CHAT);
    const current = chatDbName((await getSeat(CHAT))!);
    const old = ["brnr-e2ee-v2", "brnr-e2ee-v2:5f0c", "brnr-seats", "brnr-seats-2"];
    const kept = ["brnr-chat:stray", "other-app", "brnrish", "brnr-links"];
    for (const name of [...old, ...kept]) (await otherTab(name, true)).close();
    await resetForTests();
    await sweepEndedChats();
    const names = await dbNames();
    for (const name of old) expect(names).not.toContain(name);
    for (const name of [...kept, current, "brnr-seats-3"]) expect(names).toContain(name);
    expect(await getSeat(CHAT)).not.toBeNull();
    // Once per launch: a database that shows up later waits for the next launch.
    (await otherTab("brnr-e2ee-v2", true)).close();
    await sweepEndedChats();
    expect(await dbNames()).toContain("brnr-e2ee-v2");
  });

  it("COR-5: forgetChat waits for other tabs to close, and only then deletes the seat", async () => {
    await createdHere();
    await getDeviceId(CHAT);
    const name = chatDbName((await getSeat(CHAT))!);
    await otherTab(name, true);
    await forgetChat(CHAT);
    expect(await dbNames()).not.toContain(name);
    expect(await getSeat(CHAT)).toBeNull();
  });

  it("COR-5: a tab that won't close makes forgetChat fail; the seat stays marked for the sweep", async () => {
    await createdHere();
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
    await createdHere();
    const name = chatDbName((await getSeat(CHAT))!);
    await forgetChat(CHAT);
    await expect(keyStatus(CHAT)).rejects.toThrow("NO_CHAT_IDENTITY");
    expect(await dbNames()).not.toContain(name);
  });

  it("ZSEC-2: no database name contains the code; each chat's is its own", async () => {
    await createdHere(CHAT);
    await createdHere(OTHER);
    const names = await dbNames();
    expect(names.filter((n) => n?.includes(CHAT) || n?.includes(OTHER))).toEqual([]);
    expect(names).toContain(chatDbName((await getSeat(CHAT))!));
    expect(chatDbName((await getSeat(CHAT))!)).not.toBe(chatDbName((await getSeat(OTHER))!));
  });

  it("ZCOR-1: a refused rejoin ends the seat: secret gone, refusal kept, keys kept, no reclaim", async () => {
    await createdHere();
    const refusal = { kind: "ended", reason: "absent", by: null } as const;
    await endSeat(CHAT, refusal);
    expect(await getSeat(CHAT)).toMatchObject({ secret: "", ended: refusal });
    expect(await creatorInvite(CHAT)).not.toBeNull();
    const before = (await getSeat(CHAT))!;
    await markSeatClaimed(CHAT, Date.now() + 1_000);
    expect(await getSeat(CHAT)).toEqual(before);
    // The sweep still removes it at its end.
    await sweepEndedChats(before.chatEndsAt + 1);
    expect(await getSeat(CHAT)).toBeNull();
  });

  it("ZCOR-7: the sweep leaves a chat a tab holds open to that tab, but still caps it at two local days", async () => {
    await createdHere();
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
    await createdHere();
    const end = (await getSeat(CHAT))!.chatEndsAt;
    // This clock runs a minute fast: server time is a minute behind it.
    await markSeatClaimed(CHAT, end, -60_000);
    await sweepEndedChats(end + 30_000);
    expect(await getSeat(CHAT)).not.toBeNull();
    await sweepEndedChats(end + 61_000);
    expect(await getSeat(CHAT)).toBeNull();
  });

  it("a server skew can't keep a chat past two local days", async () => {
    await createdHere();
    const seat = (await getSeat(CHAT))!;
    await markSeatClaimed(CHAT, seat.chatEndsAt, -10 * 365 * 86_400_000);
    await sweepEndedChats(seat.createdAt + 2 * 86_400_000);
    expect(await getSeat(CHAT)).toBeNull();
  });

  it("the one-day cap is on server time: a slow clock doesn't sweep a live chat early", async () => {
    await createdHere();
    const seat = (await getSeat(CHAT))!;
    const hour = 3_600_000;
    // This clock runs an hour behind the server; the chat really ends a day after creation.
    await markSeatClaimed(CHAT, seat.createdAt + hour + 86_400_000, hour);
    await sweepEndedChats(seat.createdAt + 86_400_000 - hour / 2);
    expect(await getSeat(CHAT)).not.toBeNull();
  });

  it("COR-10: hidden and burned ids live in the chat's database and go with it", async () => {
    await createdHere();
    expect(await loadLocal(CHAT)).toEqual({ hidden: [], burns: [] });
    await saveLocal(CHAT, { hidden: ["m1", "c1"], burns: ["m2"] });
    await resetForTests();
    expect(await loadLocal(CHAT)).toEqual({ hidden: ["m1", "c1"], burns: ["m2"], deletes: [] });
    await forgetChat(CHAT);
    await expect(loadLocal(CHAT)).rejects.toThrow("NO_CHAT_IDENTITY");
  });
});

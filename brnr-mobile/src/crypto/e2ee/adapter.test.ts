// The mobile adapter (index.ts) as Bob, with in-memory storage, against Alice on the bare library.
jest.mock("expo-crypto", () => ({
  getRandomBytes: (n: number) => new Uint8Array(require("crypto").randomBytes(n)),
}));

import { createE2ee, type DeviceBundleV2, type DeviceIdentityKeyPair, type MessageV2, type SessionState } from "brnr-e2ee";
import {
  acknowledgePeerIdentityChange,
  CHAT_IDLE_DELETE_MS,
  configureE2eeStorage,
  decryptIncoming,
  encryptOutgoing,
  forgetChat,
  getOrCreateChatParticipantId,
  helloBundle,
  touchChat,
  wipeAllE2ee,
  observePeerBundle,
  peerPin,
  prekeyPublishPayloads,
  resetForTests,
} from "./index";
import { installCryptoPolyfill } from "./prng";
import type { FileApi, SecretApi } from "./store";

const CHAT = "a1b2c3d4e5f6";
const BOB = "bob-device-1";
const lib = createE2ee();
const live = () => true;
let files: Map<string, Uint8Array>;
let secrets: Map<string, string>;
let pool: Array<{ otpId: number; pk: string }>;

beforeEach(() => {
  files = new Map();
  secrets = new Map();
  pool = [];
  resetForTests();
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
  configureE2eeStorage(() => ({ files: fileApi, secrets: secretApi }));
});

function peer(deviceId = "alice-dev") {
  const self = lib.generateDeviceIdentity(deviceId);
  const bundle = lib.buildDeviceBundle({ device: self, spk: lib.generateSignedPrekey(self, 1) });
  let state: SessionState | null = null;
  return {
    self,
    bundle,
    send(to: DeviceBundleV2, text: string, as: DeviceIdentityKeyPair = self): MessageV2 {
      state ??= lib.initiateSession({ conversationId: CHAT, self: as, peerBundle: to });
      const r = lib.encrypt({
        state,
        plaintext: new TextEncoder().encode(text),
        ad: { conversationId: CHAT, senderDeviceId: as.deviceId, recipientDeviceId: to.deviceId, suite: "x25519-xchacha20poly1305-sha256-v2" as const, v: 2 },
      });
      state = r.state;
      return r.message;
    },
  };
}

async function bobBundle(deviceId = BOB): Promise<DeviceBundleV2> {
  const p = await prekeyPublishPayloads(deviceId, CHAT, "bobParticipant0001");
  pool.push(...(p.otps?.otps ?? []));
  const otp = pool.shift()!;
  return { ...p.bundle.bundle, otp };
}

it("decrypts from the pinned peer and refuses a forged initiatorBoxPk (F-4)", async () => {
  const alice = peer();
  expect(await observePeerBundle(BOB, CHAT, "aliceParticipant1", alice.bundle)).toEqual({ verified: true, blocked: false });
  const mallory = peer(alice.self.deviceId);
  const forged = mallory.send(await bobBundle(), "fake");
  expect(await decryptIncoming(BOB, CHAT, alice.self.deviceId, lib.canonicalJson(forged), live)).toMatchObject({
    kind: "failed",
    code: "E2EE_IDENTITY_MISMATCH",
  });
  const m = alice.send(await bobBundle(), "hi bob");
  expect(await decryptIncoming(BOB, CHAT, alice.self.deviceId, lib.canonicalJson(m), live)).toEqual({ kind: "text", text: "hi bob" });
});

it("pins one identity per chat and blocks on any other until acknowledged", async () => {
  const alice = peer();
  await observePeerBundle(BOB, CHAT, "aliceParticipant1", alice.bundle);
  expect(await observePeerBundle(BOB, CHAT, "intruder000000001", peer("intruder").bundle)).toEqual({ verified: true, blocked: true });
  expect(await encryptOutgoing(BOB, CHAT, "x")).toBeNull();
  await acknowledgePeerIdentityChange(BOB, CHAT);
  expect((await peerPin(BOB, CHAT))?.status).toBe("ok");
});

it("a new deviceId (panic wipe re-registration) discards the old identity, keys and pins", async () => {
  await observePeerBundle(BOB, CHAT, "aliceParticipant1", peer().bundle);
  const before = (await prekeyPublishPayloads(BOB, CHAT, "p")).bundle.bundle;
  const after = (await prekeyPublishPayloads("bob-device-2", CHAT, "p")).bundle.bundle;
  expect(after.deviceId).toBe("bob-device-2");
  expect(after.deviceSignPk).not.toBe(before.deviceSignPk);
  expect(await peerPin("bob-device-2", CHAT)).toBeNull();
});

it("installs a getRandomValues polyfill only where WebCrypto is missing", () => {
  const g = globalThis as { crypto?: unknown };
  const saved = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  try {
    Object.defineProperty(globalThis, "crypto", { value: undefined, configurable: true, writable: true });
    installCryptoPolyfill();
    const out = (g.crypto as { getRandomValues: (a: Uint8Array) => Uint8Array }).getRandomValues(new Uint8Array(32));
    expect(out.some((x) => x !== 0)).toBe(true);
    expect(() => (g.crypto as { getRandomValues: (a: unknown) => unknown }).getRandomValues(new Float32Array(1))).toThrow();
  } finally {
    if (saved) Object.defineProperty(globalThis, "crypto", saved);
  }
});

it("H1/M1: the hello bundle consumes no OTPs; each chat pool gets its own batch", async () => {
  await helloBundle(BOB);
  expect((await prekeyPublishPayloads(BOB, CHAT, "p")).otps?.otps).toHaveLength(20);
  expect((await prekeyPublishPayloads(BOB, CHAT, "p")).otps).toBeNull();
  expect((await prekeyPublishPayloads(BOB, "zzzzzzzzzzzz", "p")).otps?.otps).toHaveLength(20);
});

it("H2: wipeAllE2ee leaves no identity, key, pin, participant id or file", async () => {
  await getOrCreateChatParticipantId(BOB, CHAT);
  await observePeerBundle(BOB, CHAT, "aliceParticipant1", peer().bundle);
  await prekeyPublishPayloads(BOB, CHAT, "p");
  await wipeAllE2ee();
  expect([...secrets.keys()].filter((k) => !k.includes("counter") && k !== "brnr.e2ee.v2.wrap")).toEqual([]);
  expect([...files.keys()]).toEqual(["container"]); // only the sentinel
});

it("M2: a server-sent wipe keeps the pin; only a user action drops it", async () => {
  const alice = peer();
  await observePeerBundle(BOB, CHAT, "aliceParticipant1", alice.bundle);
  await forgetChat(BOB, CHAT, { dropPin: false });
  expect(await peerPin(BOB, CHAT)).not.toBeNull();
  expect(await observePeerBundle(BOB, CHAT, "aliceParticipant1", peer(alice.self.deviceId).bundle)).toEqual({ verified: true, blocked: true });
  await forgetChat(BOB, CHAT, { dropPin: true });
  expect(await peerPin(BOB, CHAT)).toBeNull();
});

it("M4: chats idle for a week lose sessions, pin and participant id at startup", async () => {
  const realNow = Date.now;
  try {
    await getOrCreateChatParticipantId(BOB, CHAT);
    await observePeerBundle(BOB, CHAT, "aliceParticipant1", peer().bundle);
    await touchChat(BOB, CHAT);
    const later = realNow() + CHAT_IDLE_DELETE_MS + 1000;
    Date.now = () => later;
    resetForTests();
    expect(await peerPin(BOB, CHAT)).toBeNull();
    expect(secrets.has(`brnr.chat.participant.${CHAT}`)).toBe(false);
  } finally {
    Date.now = realNow;
  }
});

it("M1: after a reinstall (files gone, keychain kept) every old key and pin is discarded", async () => {
  const before = await helloBundle(BOB);
  await prekeyPublishPayloads(BOB, CHAT, "p"); // OTP keys exist
  await observePeerBundle(BOB, CHAT, "aliceParticipant1", peer().bundle);
  files.clear();
  resetForTests();
  const after = await helloBundle(BOB);
  expect(after.deviceSignPk).not.toBe(before.deviceSignPk);
  expect([...secrets.keys()].filter((k) => k.startsWith("brnr.e2ee.v2.otp."))).toEqual([]);
  expect(await peerPin(BOB, CHAT)).toBeNull();
});

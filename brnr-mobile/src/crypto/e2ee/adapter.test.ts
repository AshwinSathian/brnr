// The mobile adapter (index.ts) as Bob, with in-memory storage, against Alice on the bare library.
jest.mock("expo-crypto", () => ({
  getRandomBytes: (n: number) => new Uint8Array(require("crypto").randomBytes(n)),
}));

import { createE2ee, SUITES, type DeviceBundleV2, type DeviceIdentityKeyPair, type MessageV2, type SessionState } from "@brnr/e2ee";
import {
  acknowledgePeerIdentityChange,
  configureE2eeStorage,
  decryptIncoming,
  encryptOutgoing,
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
        ad: { conversationId: CHAT, senderDeviceId: as.deviceId, suite: SUITES[0]!, v: 2 },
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

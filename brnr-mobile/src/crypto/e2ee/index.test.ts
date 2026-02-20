import { E2eeDeviceBundleSigPayloadVersion } from "@brnr/contracts";
import {
  E2eeSuite,
  MessageBodyType,
  getLenBucket,
  type E2eeSenderKeyMessageV1,
  type MessageEnvelope,
} from "@brnr/contracts";
import * as SecureStore from "expo-secure-store";
import nacl from "tweetnacl";
import * as naclUtil from "tweetnacl-util";
import {
  E2EE_ERRORS,
  E2EE_LIMITS,
  buildDeviceBundleSigningPayload,
  deriveMsgKeyAtCounter,
  encryptOutgoing,
  getDeviceBundle,
  initDeviceIdentity,
  isValidBundle,
  rotateChatEpoch,
  tryDecryptIncoming,
  verifyDeviceBundle,
} from "./index";

jest.mock("expo-secure-store", () => {
  const store = new Map<string, string>();
  return {
    getItemAsync: jest.fn(async (key: string) => store.get(key) ?? null),
    setItemAsync: jest.fn(async (key: string, value: string) => {
      store.set(key, value);
    }),
    deleteItemAsync: jest.fn(async (key: string) => {
      store.delete(key);
    }),
    __reset: () => {
      store.clear();
    },
  };
});

const sessionState = {
  deviceId: "00000000-0000-4000-8000-000000000001",
};

jest.mock("../../state/session", () => ({
  sessionStore: {
    getSnapshot: jest.fn(() => ({
      deviceId: sessionState.deviceId,
    })),
  },
}));

const secureStoreMock = SecureStore as typeof SecureStore & {
  __reset: () => void;
};

function bytesToB64(v: Uint8Array): string {
  return naclUtil.encodeBase64(v);
}

function makeEnvelope(
  chatId: string,
  senderDeviceId: string,
  encrypted: Awaited<ReturnType<typeof encryptOutgoing>>,
): MessageEnvelope {
  return {
    messageId: `${senderDeviceId}-${Math.random()}`,
    chatId,
    senderDeviceId,
    createdAt: new Date(0).toISOString(),
    ttlSec: 3600,
    bodyType: encrypted.bodyType,
    body: encrypted.body,
    plaintextLenBucket: encrypted.plaintextLenBucket,
  };
}

function parseBody(encrypted: Awaited<ReturnType<typeof encryptOutgoing>>): E2eeSenderKeyMessageV1 {
  return JSON.parse(encrypted.body) as E2eeSenderKeyMessageV1;
}

const RECV_KEY_PREFIX = "brnr.e2ee.recv.";

describe("device bundle signing and verification", () => {
  beforeEach(() => {
    secureStoreMock.__reset();
  });

  it("verifies v1.1 bundle round-trip", async () => {
    const bundle = await getDeviceBundle();
    const result = verifyDeviceBundle(bundle);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.verificationMode).toBe("v1_1");
    }
  });

  it("fails verification when identityBoxPkB64 is swapped", async () => {
    const bundle = await getDeviceBundle();
    const tampered = {
      ...bundle,
      identityBoxPkB64: bytesToB64(nacl.box.keyPair().publicKey),
    };

    expect(isValidBundle(tampered)).toBe(false);
  });

  it("fails verification when signedPrekeyBoxPkB64 is swapped", async () => {
    const bundle = await getDeviceBundle();
    const tampered = {
      ...bundle,
      signedPrekeyBoxPkB64: bytesToB64(nacl.box.keyPair().publicKey),
    };

    expect(isValidBundle(tampered)).toBe(false);
  });

  it("builds deterministic signing payload bytes", async () => {
    const bundle = await getDeviceBundle();
    const first = buildDeviceBundleSigningPayload(bundle);
    const second = buildDeviceBundleSigningPayload(bundle);

    expect(Array.from(first)).toEqual(Array.from(second));
  });

  it("accepts legacy bundles with legacy verification mode", async () => {
    const identity = await initDeviceIdentity();
    const legacySig = nacl.sign.detached(
      naclUtil.decodeBase64(identity.signedPrekeyBoxPkB64),
      naclUtil.decodeBase64(identity.identitySignSkB64),
    );

    const legacyBundle = {
      v: 1 as const,
      deviceId: identity.deviceId,
      identitySignPkB64: identity.identitySignPkB64,
      identityBoxPkB64: identity.identityBoxPkB64,
      signedPrekeyBoxPkB64: identity.signedPrekeyBoxPkB64,
      signedPrekeySigB64: bytesToB64(legacySig),
      createdAt: identity.signedPrekeyCreatedAt,
      bundleSigPayloadV: E2eeDeviceBundleSigPayloadVersion.LegacyV1,
    };

    const result = verifyDeviceBundle(legacyBundle);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.verificationMode).toBe("legacy_v1");
    }
  });
});

describe("sender_key_v1 receiver chain cache", () => {
  const chatId = "chat-epic2";

  beforeEach(() => {
    secureStoreMock.__reset();
    sessionState.deviceId = "00000000-0000-4000-8000-000000000001";
  });

  it("decrypts in-order and keeps skipped cache empty", async () => {
    const m1 = await encryptOutgoing(chatId, "m1");
    const m2 = await encryptOutgoing(chatId, "m2");
    const m3 = await encryptOutgoing(chatId, "m3");

    const d1 = await tryDecryptIncoming(chatId, makeEnvelope(chatId, sessionState.deviceId, m1));
    const d2 = await tryDecryptIncoming(chatId, makeEnvelope(chatId, sessionState.deviceId, m2));
    const d3 = await tryDecryptIncoming(chatId, makeEnvelope(chatId, sessionState.deviceId, m3));

    expect(d1).toBe("m1");
    expect(d2).toBe("m2");
    expect(d3).toBe("m3");

    const recvRaw = await SecureStore.getItemAsync(`${RECV_KEY_PREFIX}${chatId}`);
    expect(recvRaw).not.toBeNull();
    const recv = JSON.parse(recvRaw ?? "{}") as {
      receiverChains: Record<string, { lastDerivedCounter: number; skipped: Record<string, string> }>;
    };
    const body = parseBody(m3);
    const chainId = `${body.chatEpoch}:${body.senderDeviceId}:${body.senderKeyId}`;
    expect(recv.receiverChains[chainId].lastDerivedCounter).toBe(3);
    expect(Object.keys(recv.receiverChains[chainId].skipped)).toHaveLength(0);
  });

  it("produces bucketed length metadata and decrypts without plaintextLen", async () => {
    const encrypted = await encryptOutgoing(chatId, "hello");
    expect(encrypted.plaintextLenBucket).toBe(getLenBucket(5));
    const envelope = makeEnvelope(chatId, sessionState.deviceId, encrypted);
    expect(envelope.plaintextLen).toBeUndefined();
    expect(envelope.plaintextLenBucket).toBe(getLenBucket(5));
    expect(await tryDecryptIncoming(chatId, envelope)).toBe("hello");
  });

  it("decrypts out-of-order within window and consumes skipped key", async () => {
    const m1 = await encryptOutgoing(chatId, "m1");
    const m2 = await encryptOutgoing(chatId, "m2");
    const m3 = await encryptOutgoing(chatId, "m3");

    const d1 = await tryDecryptIncoming(chatId, makeEnvelope(chatId, sessionState.deviceId, m1));
    const d3 = await tryDecryptIncoming(chatId, makeEnvelope(chatId, sessionState.deviceId, m3));
    const d2 = await tryDecryptIncoming(chatId, makeEnvelope(chatId, sessionState.deviceId, m2));

    expect(d1).toBe("m1");
    expect(d3).toBe("m3");
    expect(d2).toBe("m2");

    const recvRaw = await SecureStore.getItemAsync(`${RECV_KEY_PREFIX}${chatId}`);
    const recv = JSON.parse(recvRaw ?? "{}") as {
      receiverChains: Record<string, { skipped: Record<string, string> }>;
    };
    const body = parseBody(m3);
    const chainId = `${body.chatEpoch}:${body.senderDeviceId}:${body.senderKeyId}`;
    expect(recv.receiverChains[chainId].skipped["2"]).toBeUndefined();
  });

  it("fails replay decrypt deterministically", async () => {
    const m1 = await encryptOutgoing(chatId, "m1");
    const m2 = await encryptOutgoing(chatId, "m2");
    const env1 = makeEnvelope(chatId, sessionState.deviceId, m1);
    const env2 = makeEnvelope(chatId, sessionState.deviceId, m2);

    expect(await tryDecryptIncoming(chatId, env1)).toBe("m1");
    expect(await tryDecryptIncoming(chatId, env2)).toBe("m2");
    expect(await tryDecryptIncoming(chatId, env2)).toBeNull();
  });

  it("rejects huge counter gap with explicit error", () => {
    const senderKey = nacl.randomBytes(32);
    expect(() =>
      deriveMsgKeyAtCounter(senderKey, undefined, E2EE_LIMITS.MAX_COUNTER_GAP + 1),
    ).toThrow(E2EE_ERRORS.CounterGapTooLarge);
  });

  it("keeps epoch chains independent", async () => {
    const e1m1 = await encryptOutgoing(chatId, "epoch1");
    const e1body = parseBody(e1m1);
    expect(await tryDecryptIncoming(chatId, makeEnvelope(chatId, sessionState.deviceId, e1m1))).toBe(
      "epoch1",
    );

    await rotateChatEpoch(chatId);
    const e2m1 = await encryptOutgoing(chatId, "epoch2");
    const e2body = parseBody(e2m1);
    expect(e2body.chatEpoch).toBe(e1body.chatEpoch + 1);
    expect(await tryDecryptIncoming(chatId, makeEnvelope(chatId, sessionState.deviceId, e2m1))).toBe(
      "epoch2",
    );

    const replayOld = await tryDecryptIncoming(chatId, makeEnvelope(chatId, sessionState.deviceId, e1m1));
    expect(replayOld).toBeNull();
  });

  it("evicts skipped keys beyond max bound deterministically", () => {
    const senderKey = nacl.randomBytes(32);
    const targetCounter = E2EE_LIMITS.MAX_SKIPPED_KEYS + 3;
    const { nextState } = deriveMsgKeyAtCounter(senderKey, undefined, targetCounter);

    expect(Object.keys(nextState.skipped)).toHaveLength(E2EE_LIMITS.MAX_SKIPPED_KEYS);
    expect(nextState.skipped[String(1)]).toBeUndefined();
    expect(nextState.skipped[String(2)]).toBeUndefined();
    expect(nextState.skipped[String(3)]).toBeDefined();
  });

  it("rejects malformed counter payloads before decrypt", async () => {
    const encrypted = await encryptOutgoing(chatId, "x");
    const body = JSON.parse(encrypted.body) as E2eeSenderKeyMessageV1;
    const invalidBody = {
      ...body,
      suite: E2eeSuite.SenderKeyV1,
      counter: 0,
    };
    const envelope: MessageEnvelope = {
      messageId: "invalid-counter",
      chatId,
      senderDeviceId: sessionState.deviceId,
      createdAt: new Date(0).toISOString(),
      ttlSec: 3600,
      bodyType: MessageBodyType.E2EEv1,
      body: JSON.stringify(invalidBody),
      plaintextLen: 1,
    };
    expect(await tryDecryptIncoming(chatId, envelope)).toBeNull();
  });
});

describe("length bucketing", () => {
  it("maps lengths to expected bucket upper bounds", () => {
    expect(getLenBucket(0)).toBe(32);
    expect(getLenBucket(32)).toBe(32);
    expect(getLenBucket(33)).toBe(64);
    expect(getLenBucket(64)).toBe(64);
    expect(getLenBucket(65)).toBe(128);
    expect(getLenBucket(2048)).toBe(2048);
    expect(getLenBucket(2049)).toBe(4096);
    expect(getLenBucket(4097)).toBe(8192);
  });
});

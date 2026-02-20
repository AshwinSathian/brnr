import { E2eeDeviceBundleSigPayloadVersion } from "@brnr/contracts";
import * as SecureStore from "expo-secure-store";
import nacl from "tweetnacl";
import * as naclUtil from "tweetnacl-util";
import {
  buildDeviceBundleSigningPayload,
  getDeviceBundle,
  initDeviceIdentity,
  isValidBundle,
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

jest.mock("../../state/session", () => ({
  sessionStore: {
    getSnapshot: jest.fn(() => ({
      deviceId: "00000000-0000-4000-8000-000000000001",
    })),
  },
}));

const secureStoreMock = SecureStore as typeof SecureStore & {
  __reset: () => void;
};

function bytesToB64(v: Uint8Array): string {
  return naclUtil.encodeBase64(v);
}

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

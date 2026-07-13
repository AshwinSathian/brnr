const mockSecureStore = new Map<string, string>();

jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(async (key: string) => mockSecureStore.get(key) ?? null),
  setItemAsync: jest.fn(async (key: string, value: string) => {
    mockSecureStore.set(key, value);
  }),
  deleteItemAsync: jest.fn(async (key: string) => {
    mockSecureStore.delete(key);
  }),
}));

jest.mock("expo-crypto", () => {
  // Required lazily inside the factory — jest.mock() factories may not
  // reference out-of-scope variables, but a fresh require() here is fine.
  const nodeCrypto = require("node:crypto") as typeof import("node:crypto");
  return {
    getRandomBytes: (size: number) => new Uint8Array(nodeCrypto.randomBytes(size)),
    randomUUID: () => nodeCrypto.randomUUID(),
    digestStringAsync: jest.fn(),
    CryptoDigestAlgorithm: { SHA256: "SHA-256" },
    CryptoEncoding: { HEX: "hex" },
  };
});

import {
  cachePeerOtp,
  consumeLocalOtp,
  ensureOtpPoolReplenished,
  localOtpCount,
  takePeerOtp,
} from "./otp";

type PublishedPayload = { otpPubKeysB64: readonly string[] };

describe("otp lifecycle (Phase 3 — 4-DH X3DH one-time-prekey pool)", () => {
  beforeEach(() => {
    mockSecureStore.clear();
  });

  it("ensureOtpPoolReplenished publishes a fresh batch of 20 once the local count crosses below the watermark of 5", async () => {
    expect(await localOtpCount()).toBe(0);

    const emitted: PublishedPayload[] = [];
    const emit = (_event: string, payload: unknown) =>
      emitted.push(payload as PublishedPayload);

    const first = await ensureOtpPoolReplenished("chatotp0001x", "participant-1", emit);
    expect(first).toBe(true);
    expect(await localOtpCount()).toBe(20);
    expect(emitted).toHaveLength(1);
    expect(emitted[0].otpPubKeysB64).toHaveLength(20);

    // Pool is healthy (20 >= watermark of 5) — a second call must be a no-op.
    const second = await ensureOtpPoolReplenished("chatotp0001x", "participant-1", emit);
    expect(second).toBe(false);
    expect(emitted).toHaveLength(1);

    // Drain the pool down to 4 (< watermark of 5) via delete-on-use consume.
    for (const otpPubKeyB64 of emitted[0].otpPubKeysB64.slice(0, 16)) {
      expect(await consumeLocalOtp(otpPubKeyB64)).not.toBeNull();
    }
    expect(await localOtpCount()).toBe(4);

    const third = await ensureOtpPoolReplenished("chatotp0001x", "participant-1", emit);
    expect(third).toBe(true);
    expect(await localOtpCount()).toBe(24);
    expect(emitted).toHaveLength(2);
  });

  it("consumeLocalOtp deletes on use — consuming the same id twice returns null the second time", async () => {
    let published: PublishedPayload | null = null;
    await ensureOtpPoolReplenished("chatotp0002x", "participant-2", (_e, p) => {
      published = p as PublishedPayload;
    });
    const otpKeyId = published!.otpPubKeysB64[0];

    const first = await consumeLocalOtp(otpKeyId);
    expect(first).not.toBeNull();
    expect(first?.publicKeyB64).toBe(otpKeyId);

    expect(await consumeLocalOtp(otpKeyId)).toBeNull();
  });

  it("consumeLocalOtp returns null for an id this device never held", async () => {
    expect(await consumeLocalOtp("unknown-otp-key-id")).toBeNull();
  });

  it("cachePeerOtp/takePeerOtp hands back a cached peer OTP exactly once", () => {
    cachePeerOtp("peer-device-1", { otpKeyId: "k1", otpPubKeyB64: "pk1" });
    expect(takePeerOtp("peer-device-1")).toEqual({ otpKeyId: "k1", otpPubKeyB64: "pk1" });
    expect(takePeerOtp("peer-device-1")).toBeUndefined();
  });

  it("cachePeerOtp is a no-op when given null (no OTP available for that peer)", () => {
    cachePeerOtp("peer-device-2", null);
    expect(takePeerOtp("peer-device-2")).toBeUndefined();
  });
});

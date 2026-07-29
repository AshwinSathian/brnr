import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import type { DeviceKeyBundleV1, MessageEnvelope } from "@brnr/contracts";
import { DEVICE_BUNDLE_SIG_PAYLOAD_TAG, MessageBodyType } from "@brnr/contracts";
import { beforeEach, describe, expect, it, vi } from "vitest";
import nacl from "tweetnacl";
import * as naclUtil from "tweetnacl-util";
import {
  buildAssociatedData,
  encryptRatchetMessage,
  initializeAsInitiator,
} from "@brnr/crypto";

// Native crypto.randomUUID / getRandomValues are used by getOrCreateIdentity.
// jsdom-less "node" test environment still exposes the Web Crypto API via
// Node's global `crypto`, matching what the app relies on in the browser.

async function makeVerifiedBundle(): Promise<{
  bundle: DeviceKeyBundleV1;
  signKp: nacl.SignKeyPair;
}> {
  const { buildDeviceBundleSigningPayload } = await import("./webE2ee");
  const signKp = nacl.sign.keyPair();
  const boxKp = nacl.box.keyPair();
  const spkKp = nacl.box.keyPair();
  const fields = {
    v: 1 as const,
    deviceId: crypto.randomUUID(),
    identitySignPkB64: naclUtil.encodeBase64(signKp.publicKey),
    identityBoxPkB64: naclUtil.encodeBase64(boxKp.publicKey),
    signedPrekeyBoxPkB64: naclUtil.encodeBase64(spkKp.publicKey),
    createdAt: new Date().toISOString(),
  };
  const sig = nacl.sign.detached(
    buildDeviceBundleSigningPayload(fields),
    signKp.secretKey,
  );
  const bundle: DeviceKeyBundleV1 = {
    ...fields,
    bundleSigPayloadV: DEVICE_BUNDLE_SIG_PAYLOAD_TAG,
    signedPrekeySigB64: naclUtil.encodeBase64(sig),
  };
  return { bundle, signKp };
}

describe("webE2ee", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  describe("verifyDeviceBundle / tryEncryptOutgoing signature verification", () => {
    it("returns null for a bundle with a tampered signedPrekeyBoxPkB64 — never derives a session", async () => {
      const { tryEncryptOutgoing, getOrCreateIdentity, initWebSession } = await import(
        "./webE2ee"
      );
      const identity = await getOrCreateIdentity();
      initWebSession(identity, identity.deviceId);

      const { bundle } = await makeVerifiedBundle();
      const tampered: DeviceKeyBundleV1 = {
        ...bundle,
        // Signature no longer matches this field.
        signedPrekeyBoxPkB64: naclUtil.encodeBase64(nacl.box.keyPair().publicKey),
      };

      const result = tryEncryptOutgoing(
        "chat123456ab",
        "hello",
        tampered,
        "peer-participant-0000000000000",
      );
      expect(result).toBeNull();
    });

    it("succeeds for a correctly-signed bundle", async () => {
      const { tryEncryptOutgoing, getOrCreateIdentity, initWebSession } = await import(
        "./webE2ee"
      );
      const identity = await getOrCreateIdentity();
      initWebSession(identity, identity.deviceId);

      const { bundle } = await makeVerifiedBundle();
      const result = tryEncryptOutgoing(
        "chat123456ab",
        "hello",
        bundle,
        "peer-participant-0000000000000",
      );
      expect(result).not.toBeNull();
    });
  });

  describe("TOFU pinning / OQ4 blocking", () => {
    it("pins on first observation and does not block", async () => {
      const { observePeerBundle } = await import("./webE2ee");
      const { bundle } = await makeVerifiedBundle();

      const result = await observePeerBundle(
        "chatabcdef01",
        "participant-aaaaaaaaaaaaaaaa",
        bundle,
      );
      expect(result).toEqual({ verified: true, blocked: false });
    });

    it("blocks when a later observation carries a different identity key, and tryEncryptOutgoing refuses to send", async () => {
      const { observePeerBundle, isPeerBlocked, tryEncryptOutgoing, getOrCreateIdentity, initWebSession } =
        await import("./webE2ee");

      const identity = await getOrCreateIdentity();
      initWebSession(identity, identity.deviceId);

      const chatId = "chatabcdef02";
      const participantId = "participant-bbbbbbbbbbbbbbbb";

      const { bundle: firstBundle } = await makeVerifiedBundle();
      const first = await observePeerBundle(chatId, participantId, firstBundle);
      expect(first).toEqual({ verified: true, blocked: false });

      const { bundle: secondBundle } = await makeVerifiedBundle();
      const second = await observePeerBundle(chatId, participantId, secondBundle);
      expect(second).toEqual({ verified: true, blocked: true });

      expect(isPeerBlocked(chatId, participantId)).toBe(true);

      const sendResult = tryEncryptOutgoing(chatId, "hi", secondBundle, participantId);
      expect(sendResult).toBeNull();
    });

    it("acknowledgePeerIdentityChange clears the block and re-enables sending", async () => {
      const {
        observePeerBundle,
        isPeerBlocked,
        acknowledgePeerIdentityChange,
        tryEncryptOutgoing,
        getOrCreateIdentity,
        initWebSession,
      } = await import("./webE2ee");

      const identity = await getOrCreateIdentity();
      initWebSession(identity, identity.deviceId);

      const chatId = "chatabcdef03";
      const participantId = "participant-cccccccccccccccc";

      const { bundle: firstBundle } = await makeVerifiedBundle();
      await observePeerBundle(chatId, participantId, firstBundle);

      const { bundle: secondBundle } = await makeVerifiedBundle();
      await observePeerBundle(chatId, participantId, secondBundle);
      expect(isPeerBlocked(chatId, participantId)).toBe(true);

      await acknowledgePeerIdentityChange(chatId, participantId);
      expect(isPeerBlocked(chatId, participantId)).toBe(false);

      const sendResult = tryEncryptOutgoing(chatId, "hi", secondBundle, participantId);
      expect(sendResult).not.toBeNull();
    });

    it("rejects an unverified (tampered) bundle without pinning or clearing an existing block", async () => {
      const { observePeerBundle } = await import("./webE2ee");
      const { bundle } = await makeVerifiedBundle();
      const tampered: DeviceKeyBundleV1 = {
        ...bundle,
        signedPrekeySigB64: naclUtil.encodeBase64(nacl.randomBytes(64)),
      };

      const result = await observePeerBundle(
        "chatabcdef04",
        "participant-dddddddddddddddd",
        tampered,
      );
      expect(result).toEqual({ verified: false });
    });
  });

  describe("one-time prekeys (OTP) — 4-DH X3DH lifecycle (Phase 3)", () => {
    // The OTP pool is a per-device (not per-chat) store, so — unlike the TOFU
    // pinning tests above, which deliberately reuse the same fake-IndexedDB
    // backing store to prove cross-restart persistence — each of these tests
    // needs a clean slate to make its watermark/count assertions
    // deterministic. Resetting `indexedDB` (in addition to the outer
    // `vi.resetModules()`, which only clears the in-memory otpCache) gives
    // each test both a fresh module instance and a fresh backing store.
    beforeEach(() => {
      (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    });

    it("ensureOtpPoolReplenished publishes a fresh batch once the local count crosses below the watermark of 5", async () => {
      const { getOrCreateIdentity, initWebSession, initOtpStore, ensureOtpPoolReplenished, consumeLocalOtp, localOtpCount } =
        await import("./webE2ee");

      const identity = await getOrCreateIdentity();
      initWebSession(identity, identity.deviceId);
      await initOtpStore();

      expect(localOtpCount()).toBe(0);

      const emitted: Array<{ otpPubKeysB64: readonly string[] }> = [];
      const emit = (_event: string, payload: unknown) =>
        emitted.push(payload as { otpPubKeysB64: readonly string[] });

      const first = await ensureOtpPoolReplenished("chatotp0002x", identity.deviceId, emit);
      expect(first).toBe(true);
      expect(localOtpCount()).toBe(20);
      expect(emitted).toHaveLength(1);
      expect(emitted[0].otpPubKeysB64).toHaveLength(20);

      // Pool is healthy (20 >= watermark of 5) — a second call must be a no-op.
      const second = await ensureOtpPoolReplenished("chatotp0002x", identity.deviceId, emit);
      expect(second).toBe(false);
      expect(emitted).toHaveLength(1);

      // Drain the pool down to 4 (< watermark of 5) via delete-on-use consume.
      for (const otpPubKeyB64 of emitted[0].otpPubKeysB64.slice(0, 16)) {
        expect(consumeLocalOtp(otpPubKeyB64)).not.toBeNull();
      }
      expect(localOtpCount()).toBe(4);

      const third = await ensureOtpPoolReplenished("chatotp0002x", identity.deviceId, emit);
      expect(third).toBe(true);
      expect(localOtpCount()).toBe(24);
      expect(emitted).toHaveLength(2);
    });

    it("consumeLocalOtp deletes on use — consuming the same id twice returns null the second time", async () => {
      const { getOrCreateIdentity, initWebSession, initOtpStore, ensureOtpPoolReplenished, consumeLocalOtp } =
        await import("./webE2ee");

      const identity = await getOrCreateIdentity();
      initWebSession(identity, identity.deviceId);
      await initOtpStore();

      let published: { otpPubKeysB64: readonly string[] } | null = null;
      await ensureOtpPoolReplenished("chatotp0003x", identity.deviceId, (_e, p) => {
        published = p as { otpPubKeysB64: readonly string[] };
      });
      const otpKeyId = published!.otpPubKeysB64[0];

      const first = consumeLocalOtp(otpKeyId);
      expect(first).not.toBeNull();
      expect(first?.publicKeyB64).toBe(otpKeyId);

      expect(consumeLocalOtp(otpKeyId)).toBeNull();
    });

    it("consumeLocalOtp returns null for an id this device never held", async () => {
      const { getOrCreateIdentity, initWebSession, initOtpStore, consumeLocalOtp } = await import("./webE2ee");
      const identity = await getOrCreateIdentity();
      initWebSession(identity, identity.deviceId);
      await initOtpStore();

      expect(consumeLocalOtp("unknown-otp-key-id")).toBeNull();
    });

    it("tryDecryptIncoming folds a published OTP into a fresh incoming session (4-DH) and deletes it from local storage on use", async () => {
      const {
        getOrCreateIdentity,
        initWebSession,
        initOtpStore,
        ensureOtpPoolReplenished,
        consumeLocalOtp,
        tryDecryptIncoming,
      } = await import("./webE2ee");

      const identity = await getOrCreateIdentity();
      initWebSession(identity, identity.deviceId);
      await initOtpStore();

      const chatId = "chatotp0004x";
      let published: { otpPubKeysB64: readonly string[] } | null = null;
      await ensureOtpPoolReplenished(chatId, identity.deviceId, (_e, p) => {
        published = p as { otpPubKeysB64: readonly string[] };
      });
      const otpPubKeyB64 = published!.otpPubKeysB64[0];

      // Synthetic remote initiator ("Alice") handshaking against our own
      // identity's signed prekey, folding in the OTP we just published —
      // exercises the same wiring tryDecryptIncoming uses in production
      // without needing a second full webE2ee module instance (identity is
      // a device-wide singleton by design, so simulating two on-device
      // identities isn't representative of real usage; @brnr/crypto's own
      // doubleRatchet.otp.test.ts already covers pure two-party protocol
      // correctness in isolation).
      const aliceIdKp = nacl.box.keyPair();
      const aliceEphKp = nacl.box.keyPair();
      const init = initializeAsInitiator({
        localIdentitySkB64: naclUtil.encodeBase64(aliceIdKp.secretKey),
        localEphemeral: {
          publicKeyB64: naclUtil.encodeBase64(aliceEphKp.publicKey),
          secretKeyB64: naclUtil.encodeBase64(aliceEphKp.secretKey),
        },
        remoteIdentityPkB64: identity.bundle.identityBoxPkB64,
        remoteSignedPrekeyPkB64: identity.bundle.signedPrekeyBoxPkB64,
        remoteOtp: { otpKeyId: otpPubKeyB64, otpPubKeyB64 },
      });

      const aliceParticipantId = "alice-participant-0000000000000";
      const ad = buildAssociatedData({
        chatId,
        senderParticipantId: aliceParticipantId,
        senderHandle: `${chatId}:${aliceParticipantId}`,
      });
      const first = encryptRatchetMessage({
        state: init.state,
        plaintext: "hi via 4dh",
        associatedData: ad,
        includeHandshake: init.handshake,
      });

      const envelope: MessageEnvelope = {
        messageId: crypto.randomUUID(),
        chatId,
        senderDeviceId: "alice-device-id-aaaaaaaaaaaaaaaa",
        createdAt: new Date().toISOString(),
        ttlSec: 3600,
        bodyType: MessageBodyType.E2EE,
        body: JSON.stringify(first.message),
      };

      const plaintext = tryDecryptIncoming(chatId, envelope, identity, aliceParticipantId);
      expect(plaintext).toBe("hi via 4dh");

      // Delete-on-use: the OTP must be gone from local storage now.
      expect(consumeLocalOtp(otpPubKeyB64)).toBeNull();
    });
  });

  describe("getOrCreateIdentity persistence", () => {
    beforeEach(() => {
      (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    });

    it("survives a simulated browser restart (module reload) via IndexedDB", async () => {
      const mod1 = await import("./webE2ee");
      const identity1 = await mod1.getOrCreateIdentity();

      // Simulate a restart: reset the JS module registry (drops in-memory
      // caches) but keep the fake IndexedDB backing store, which persists
      // independently of module state — same as a real browser restart.
      vi.resetModules();
      const mod2 = await import("./webE2ee");
      const identity2 = await mod2.getOrCreateIdentity();

      expect(identity2.deviceId).toBe(identity1.deviceId);
      expect(identity2.bundle.identitySignPkB64).toBe(identity1.bundle.identitySignPkB64);
    });

    it("reports identity confidence 'new' on first mint and 'recognized' after a simulated restart", async () => {
      const mod1 = await import("./webE2ee");
      expect(mod1.getIdentityConfidence()).toBeNull();
      const identity1 = await mod1.getOrCreateIdentity();
      expect(mod1.getIdentityConfidence()).toBe("new");

      vi.resetModules();
      const mod2 = await import("./webE2ee");
      const identity2 = await mod2.getOrCreateIdentity();
      expect(identity2.deviceId).toBe(identity1.deviceId);
      expect(mod2.getIdentityConfidence()).toBe("recognized");
    });

    it("recovers after a transient IndexedDB open failure instead of permanently disabling persistence for the rest of the session", async () => {
      // Simulates the exact failure mode that used to cause a silent,
      // permanent re-mint: the first indexedDB.open() call fails (e.g. a
      // transient storage-eviction hiccup), but IndexedDB itself is
      // otherwise usable. Before the fix, openDb() cached the rejected
      // promise forever, so every later idbGet/idbSet call — including the
      // write of the freshly minted identity — would silently no-op against
      // that same dead promise.
      const realFactory = new IDBFactory();
      let failNext = true;
      const flakyIndexedDB = {
        open: (name: string, version?: number) => {
          if (failNext) {
            failNext = false;
            const fakeReq: Partial<IDBOpenDBRequest> = {};
            queueMicrotask(() => {
              (fakeReq as { error: Error }).error = new Error(
                "simulated transient open failure",
              );
              (fakeReq.onerror as ((ev: unknown) => void) | undefined)?.(
                new Event("error"),
              );
            });
            return fakeReq as IDBOpenDBRequest;
          }
          return realFactory.open(name, version);
        },
      } as unknown as IDBFactory;
      (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = flakyIndexedDB;

      const mod = await import("./webE2ee");
      const identity1 = await mod.getOrCreateIdentity();
      // The identity write must have succeeded on the retried (second) open
      // — confirmed by verify-by-readback reporting "new", not "unavailable".
      expect(mod.getIdentityConfidence()).toBe("new");

      // And it must actually be persisted: a fresh module instance against
      // the same (now-healthy) backing store finds it.
      vi.resetModules();
      (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = realFactory;
      const mod2 = await import("./webE2ee");
      const identity2 = await mod2.getOrCreateIdentity();
      expect(identity2.deviceId).toBe(identity1.deviceId);
      expect(mod2.getIdentityConfidence()).toBe("recognized");
    });
  });
});

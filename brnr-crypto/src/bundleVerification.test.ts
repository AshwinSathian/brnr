import { describe, expect, it } from "vitest";
import { DEVICE_BUNDLE_SIG_PAYLOAD_TAG } from "@brnr/contracts";
import type { DeviceKeyBundleV1 } from "@brnr/contracts";
import nacl from "tweetnacl";
import * as naclUtil from "tweetnacl-util";
import {
  buildDeviceBundleSigningPayload,
  isValidBundle,
  signDeviceBundlePayload,
  verifyDeviceBundle,
} from "./bundleVerification";

function b64(bytes: Uint8Array): string {
  return naclUtil.encodeBase64(bytes);
}

function makeBundle(signKp: nacl.SignKeyPair): DeviceKeyBundleV1 {
  const fields = {
    v: 1 as const,
    deviceId: "00000000-0000-4000-8000-000000000001",
    identitySignPkB64: b64(signKp.publicKey),
    identityBoxPkB64: b64(nacl.box.keyPair().publicKey),
    signedPrekeyBoxPkB64: b64(nacl.box.keyPair().publicKey),
    createdAt: new Date().toISOString(),
  };
  const sig = signDeviceBundlePayload(fields, b64(signKp.secretKey));
  return {
    ...fields,
    bundleSigPayloadV: DEVICE_BUNDLE_SIG_PAYLOAD_TAG,
    signedPrekeySigB64: sig,
  };
}

describe("verifyDeviceBundle (shared by web, mobile, and the server)", () => {
  it("accepts a correctly-signed bundle", () => {
    const signKp = nacl.sign.keyPair();
    const bundle = makeBundle(signKp);
    expect(verifyDeviceBundle(bundle).ok).toBe(true);
    expect(isValidBundle(bundle)).toBe(true);
  });

  it("rejects a bundle whose signedPrekeyBoxPkB64 was tampered with after signing", () => {
    const signKp = nacl.sign.keyPair();
    const bundle = makeBundle(signKp);
    const tampered: DeviceKeyBundleV1 = {
      ...bundle,
      signedPrekeyBoxPkB64: b64(nacl.box.keyPair().publicKey),
    };
    expect(verifyDeviceBundle(tampered).ok).toBe(false);
  });

  it("rejects a bundle signed with an unrecognized payload tag", () => {
    const signKp = nacl.sign.keyPair();
    const bundle = makeBundle(signKp);
    const untagged = {
      ...bundle,
      bundleSigPayloadV: "device_bundle_unknown",
    } as unknown as DeviceKeyBundleV1;
    expect(verifyDeviceBundle(untagged).ok).toBe(false);
  });

  it("rejects a bundle signed under a raw (non-canonical) payload", () => {
    const signKp = nacl.sign.keyPair();
    const fields = {
      v: 1 as const,
      deviceId: "00000000-0000-4000-8000-000000000002",
      identitySignPkB64: b64(signKp.publicKey),
      identityBoxPkB64: b64(nacl.box.keyPair().publicKey),
      signedPrekeyBoxPkB64: b64(nacl.box.keyPair().publicKey),
      createdAt: new Date().toISOString(),
    };
    const rawSig = nacl.sign.detached(
      naclUtil.decodeBase64(fields.signedPrekeyBoxPkB64),
      signKp.secretKey,
    );
    const bundle: DeviceKeyBundleV1 = {
      ...fields,
      bundleSigPayloadV: DEVICE_BUNDLE_SIG_PAYLOAD_TAG,
      signedPrekeySigB64: b64(rawSig),
    };
    expect(verifyDeviceBundle(bundle).ok).toBe(false);
  });

  it("buildDeviceBundleSigningPayload is deterministic for identical fields", () => {
    const signKp = nacl.sign.keyPair();
    const bundle = makeBundle(signKp);
    const p1 = buildDeviceBundleSigningPayload(bundle);
    const p2 = buildDeviceBundleSigningPayload(bundle);
    expect(b64(p1)).toBe(b64(p2));
  });
});

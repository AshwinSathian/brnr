/**
 * Device-bundle signing/verification — the single implementation shared by
 * both clients AND the server. A signed prekey bundle's signature must
 * verify identically everywhere it's checked: on the wire when a peer's
 * bundle is fetched (web/mobile), and again server-side before a bundle is
 * ever persisted (brnr-api), so a malformed/forged bundle is rejected at
 * the earliest point rather than relying on clients alone to catch it.
 */
import type { DeviceKeyBundleV1 } from "@brnr/contracts";
import { DEVICE_BUNDLE_SIG_PAYLOAD_TAG } from "@brnr/contracts";
import nacl from "tweetnacl";
import { b64ToBytes, bytesToB64, utf8ToBytes } from "./codec";

type SignableBundleFields = Readonly<{
  v: 1;
  deviceId: string;
  createdAt: string;
  identitySignPkB64: string;
  identityBoxPkB64: string;
  signedPrekeyBoxPkB64: string;
}>;

export function buildDeviceBundleSigningPayload(bundle: SignableBundleFields): Uint8Array {
  const canonical = JSON.stringify({
    v: bundle.v,
    deviceId: bundle.deviceId,
    createdAt: bundle.createdAt,
    identitySignPkB64: bundle.identitySignPkB64,
    identityBoxPkB64: bundle.identityBoxPkB64,
    signedPrekeyBoxPkB64: bundle.signedPrekeyBoxPkB64,
  });
  return utf8ToBytes(canonical);
}

export function signDeviceBundlePayload(
  bundle: SignableBundleFields,
  identitySignSkB64: string,
): string {
  return bytesToB64(
    nacl.sign.detached(buildDeviceBundleSigningPayload(bundle), b64ToBytes(identitySignSkB64)),
  );
}

export type BundleVerificationResult = Readonly<{ ok: boolean }>;

/**
 * Verifies a device bundle's signature: a detached signature over the
 * canonical field set built by buildDeviceBundleSigningPayload, tagged with
 * the current DEVICE_BUNDLE_SIG_PAYLOAD_TAG. A bundle missing or mistagged
 * bundleSigPayloadV, or with a signature that doesn't verify, is rejected.
 */
export function verifyDeviceBundle(bundle: DeviceKeyBundleV1): BundleVerificationResult {
  if (bundle.v !== 1) return { ok: false };
  if (bundle.bundleSigPayloadV !== DEVICE_BUNDLE_SIG_PAYLOAD_TAG) return { ok: false };
  try {
    const ok = nacl.sign.detached.verify(
      buildDeviceBundleSigningPayload(bundle),
      b64ToBytes(bundle.signedPrekeySigB64),
      b64ToBytes(bundle.identitySignPkB64),
    );
    return { ok };
  } catch {
    return { ok: false };
  }
}

export function isValidBundle(bundle: DeviceKeyBundleV1): boolean {
  return verifyDeviceBundle(bundle).ok;
}

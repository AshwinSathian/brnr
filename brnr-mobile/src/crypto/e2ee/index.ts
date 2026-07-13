import type {
  ChatId,
  DeviceKeyBundleV1,
  ParticipantId,
} from "@brnr/contracts";
import { DEVICE_BUNDLE_SIG_PAYLOAD_TAG } from "@brnr/contracts";
import {
  computeSafetyNumber as computeSafetyNumberGroups,
  formatSafetyNumber,
  isValidBundle,
  signDeviceBundlePayload,
} from "@brnr/crypto";
import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import nacl from "tweetnacl";
import * as naclUtil from "tweetnacl-util";
import { sessionStore } from "../../state/session";
import { ensureNaclPrng } from "./prng";

export {
  buildDeviceBundleSigningPayload,
  isValidBundle,
  verifyDeviceBundle,
} from "@brnr/crypto";

ensureNaclPrng();

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

const SECURE_KEYS = {
  identitySignPkB64: "brnr.e2ee.identity.signPk",
  identitySignSkB64: "brnr.e2ee.identity.signSk",
  identityBoxPkB64: "brnr.e2ee.identity.boxPk",
  identityBoxSkB64: "brnr.e2ee.identity.boxSk",
  signedPrekeyBoxPkB64: "brnr.e2ee.identity.signedPrekeyPk",
  signedPrekeyBoxSkB64: "brnr.e2ee.identity.signedPrekeySk",
  signedPrekeySigB64: "brnr.e2ee.identity.signedPrekeySig",
  signedPrekeyCreatedAt: "brnr.e2ee.identity.signedPrekeyCreatedAt",
} as const;

const CHAT_KEYS = {
  participantId: (chatId: ChatId) => `brnr.chat.participant.${chatId}`,
  pins: (chatId: ChatId) => `brnr.e2ee.pins.${chatId}`,
} as const;

const participantIdFallbackCache = new Map<ChatId, ParticipantId>();

type DeviceIdentity = Readonly<{
  deviceId: string;
  identitySignPkB64: string;
  identitySignSkB64: string;
  identityBoxPkB64: string;
  identityBoxSkB64: string;
  signedPrekeyBoxPkB64: string;
  signedPrekeyBoxSkB64: string;
  signedPrekeySigB64: string;
  signedPrekeyCreatedAt: string;
}>;

type PinEntry = Readonly<{
  identitySignPkB64: string;
  identityBoxPkB64: string;
  status: "ok" | "identity_changed";
}>;

type PinsStore = Readonly<{
  pins: Record<string, PinEntry>;
}>;

function readOwnDeviceId(): string {
  const deviceId = sessionStore.getSnapshot().deviceId;
  if (!deviceId) throw new Error("DEVICE_ID_UNAVAILABLE");
  return deviceId;
}

function bytesToB64(v: Uint8Array): string {
  return naclUtil.encodeBase64(v);
}

function nowIso(): string {
  return new Date().toISOString();
}

async function readJson<T>(key: string, fallback: T): Promise<T> {
  const raw = await SecureStore.getItemAsync(key);
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function writeJson<T>(key: string, value: T): Promise<void> {
  await SecureStore.setItemAsync(key, JSON.stringify(value));
}

export async function getOrCreateChatParticipantId(
  chatId: ChatId,
): Promise<ParticipantId> {
  const key = CHAT_KEYS.participantId(chatId);
  const cached = participantIdFallbackCache.get(chatId);
  if (cached) return cached;

  try {
    const existing = await SecureStore.getItemAsync(key);
    if (existing) {
      participantIdFallbackCache.set(chatId, existing);
      return existing;
    }
  } catch {
    // Continue with generated fallback.
  }

  // Avoid hard dependency on tweetnacl RNG availability for chat join.
  const participantId = Crypto.randomUUID().replace(/-/g, "");
  participantIdFallbackCache.set(chatId, participantId);

  try {
    await SecureStore.setItemAsync(key, participantId);
  } catch {
    // Non-fatal: keep in-memory id for this app session.
  }

  return participantId;
}

async function maybeRotateSignedPrekey(params: {
  deviceId: string;
  identitySignPkB64: string;
  identityBoxPkB64: string;
  identitySignSkB64: string;
}): Promise<void> {
  const createdAt = await SecureStore.getItemAsync(SECURE_KEYS.signedPrekeyCreatedAt);
  const createdMs = createdAt ? Date.parse(createdAt) : Number.NaN;
  const expired = !Number.isFinite(createdMs) || Date.now() - createdMs >= SEVEN_DAYS_MS;
  if (!expired) return;

  const signedPrekey = nacl.box.keyPair();
  const created = nowIso();
  const unsignedBundle: DeviceKeyBundleV1 = {
    v: 1,
    bundleSigPayloadV: DEVICE_BUNDLE_SIG_PAYLOAD_TAG,
    deviceId: params.deviceId,
    identitySignPkB64: params.identitySignPkB64,
    identityBoxPkB64: params.identityBoxPkB64,
    signedPrekeyBoxPkB64: bytesToB64(signedPrekey.publicKey),
    signedPrekeySigB64: "",
    createdAt: created,
  };
  const sig = signDeviceBundlePayload(unsignedBundle, params.identitySignSkB64);

  await Promise.all([
    SecureStore.setItemAsync(
      SECURE_KEYS.signedPrekeyBoxPkB64,
      bytesToB64(signedPrekey.publicKey),
    ),
    SecureStore.setItemAsync(
      SECURE_KEYS.signedPrekeyBoxSkB64,
      bytesToB64(signedPrekey.secretKey),
    ),
    SecureStore.setItemAsync(SECURE_KEYS.signedPrekeySigB64, sig),
    SecureStore.setItemAsync(SECURE_KEYS.signedPrekeyCreatedAt, created),
  ]);
}

export async function initDeviceIdentity(): Promise<DeviceIdentity> {
  const deviceId = readOwnDeviceId();

  let identitySignPkB64 = await SecureStore.getItemAsync(SECURE_KEYS.identitySignPkB64);
  let identitySignSkB64 = await SecureStore.getItemAsync(SECURE_KEYS.identitySignSkB64);
  let identityBoxPkB64 = await SecureStore.getItemAsync(SECURE_KEYS.identityBoxPkB64);
  let identityBoxSkB64 = await SecureStore.getItemAsync(SECURE_KEYS.identityBoxSkB64);

  if (!identitySignPkB64 || !identitySignSkB64) {
    const kp = nacl.sign.keyPair();
    identitySignPkB64 = bytesToB64(kp.publicKey);
    identitySignSkB64 = bytesToB64(kp.secretKey);
    await Promise.all([
      SecureStore.setItemAsync(SECURE_KEYS.identitySignPkB64, identitySignPkB64),
      SecureStore.setItemAsync(SECURE_KEYS.identitySignSkB64, identitySignSkB64),
    ]);
  }

  if (!identityBoxPkB64 || !identityBoxSkB64) {
    const kp = nacl.box.keyPair();
    identityBoxPkB64 = bytesToB64(kp.publicKey);
    identityBoxSkB64 = bytesToB64(kp.secretKey);
    await Promise.all([
      SecureStore.setItemAsync(SECURE_KEYS.identityBoxPkB64, identityBoxPkB64),
      SecureStore.setItemAsync(SECURE_KEYS.identityBoxSkB64, identityBoxSkB64),
    ]);
  }

  if (!identitySignPkB64 || !identitySignSkB64 || !identityBoxPkB64 || !identityBoxSkB64) {
    throw new Error("DEVICE_IDENTITY_UNAVAILABLE");
  }

  await maybeRotateSignedPrekey({
    deviceId,
    identitySignPkB64,
    identityBoxPkB64,
    identitySignSkB64,
  });

  let signedPrekeyBoxPkB64 = await SecureStore.getItemAsync(SECURE_KEYS.signedPrekeyBoxPkB64);
  let signedPrekeyBoxSkB64 = await SecureStore.getItemAsync(SECURE_KEYS.signedPrekeyBoxSkB64);
  let signedPrekeySigB64 = await SecureStore.getItemAsync(SECURE_KEYS.signedPrekeySigB64);
  let signedPrekeyCreatedAt = await SecureStore.getItemAsync(SECURE_KEYS.signedPrekeyCreatedAt);

  if (
    !signedPrekeyBoxPkB64 ||
    !signedPrekeyBoxSkB64 ||
    !signedPrekeySigB64 ||
    !signedPrekeyCreatedAt
  ) {
    await maybeRotateSignedPrekey({
      deviceId,
      identitySignPkB64,
      identityBoxPkB64,
      identitySignSkB64,
    });
    signedPrekeyBoxPkB64 = (await SecureStore.getItemAsync(SECURE_KEYS.signedPrekeyBoxPkB64)) ?? "";
    signedPrekeyBoxSkB64 = (await SecureStore.getItemAsync(SECURE_KEYS.signedPrekeyBoxSkB64)) ?? "";
    signedPrekeySigB64 = (await SecureStore.getItemAsync(SECURE_KEYS.signedPrekeySigB64)) ?? "";
    signedPrekeyCreatedAt =
      (await SecureStore.getItemAsync(SECURE_KEYS.signedPrekeyCreatedAt)) ?? nowIso();
  }

  return {
    deviceId,
    identitySignPkB64,
    identitySignSkB64,
    identityBoxPkB64,
    identityBoxSkB64,
    signedPrekeyBoxPkB64,
    signedPrekeyBoxSkB64,
    signedPrekeySigB64,
    signedPrekeyCreatedAt,
  };
}

export async function getDeviceBundle(): Promise<DeviceKeyBundleV1> {
  const id = await initDeviceIdentity();
  const bundleToSign: DeviceKeyBundleV1 = {
    v: 1,
    bundleSigPayloadV: DEVICE_BUNDLE_SIG_PAYLOAD_TAG,
    deviceId: id.deviceId,
    identitySignPkB64: id.identitySignPkB64,
    identityBoxPkB64: id.identityBoxPkB64,
    signedPrekeyBoxPkB64: id.signedPrekeyBoxPkB64,
    signedPrekeySigB64: "",
    createdAt: id.signedPrekeyCreatedAt,
  };
  const sig = signDeviceBundlePayload(bundleToSign, id.identitySignSkB64);
  if (sig !== id.signedPrekeySigB64) {
    await SecureStore.setItemAsync(SECURE_KEYS.signedPrekeySigB64, sig);
  }
  return {
    v: 1,
    bundleSigPayloadV: DEVICE_BUNDLE_SIG_PAYLOAD_TAG,
    deviceId: id.deviceId,
    identitySignPkB64: id.identitySignPkB64,
    identityBoxPkB64: id.identityBoxPkB64,
    signedPrekeyBoxPkB64: id.signedPrekeyBoxPkB64,
    signedPrekeySigB64: sig,
    createdAt: id.signedPrekeyCreatedAt,
  };
}

export async function pinOrWarnDevice(
  chatId: ChatId,
  participantId: ParticipantId,
  deviceBundle: DeviceKeyBundleV1,
): Promise<{ ok: boolean; warning?: string }> {
  if (!isValidBundle(deviceBundle)) {
    return { ok: false, warning: `Invalid device key bundle for ${deviceBundle.deviceId}` };
  }

  const store = await readJson<PinsStore>(CHAT_KEYS.pins(chatId), { pins: {} });
  const existing = store.pins[participantId];

  if (!existing) {
    const next: PinsStore = {
      pins: {
        ...store.pins,
        [participantId]: {
          identitySignPkB64: deviceBundle.identitySignPkB64,
          identityBoxPkB64: deviceBundle.identityBoxPkB64,
          status: "ok",
        },
      },
    };
    await writeJson(CHAT_KEYS.pins(chatId), next);
    return { ok: true };
  }

  if (
    existing.identitySignPkB64 !== deviceBundle.identitySignPkB64 ||
    existing.identityBoxPkB64 !== deviceBundle.identityBoxPkB64
  ) {
    const next: PinsStore = {
      pins: {
        ...store.pins,
        [participantId]: {
          identitySignPkB64: deviceBundle.identitySignPkB64,
          identityBoxPkB64: deviceBundle.identityBoxPkB64,
          status: "identity_changed",
        },
      },
    };
    await writeJson(CHAT_KEYS.pins(chatId), next);
    return {
      ok: false,
      warning: "A participant's security identity changed. Messages may be intercepted.",
    };
  }

  return { ok: true };
}

export async function clearChatSecrets(chatId: ChatId): Promise<void> {
  await Promise.all([
    SecureStore.deleteItemAsync(CHAT_KEYS.participantId(chatId)),
    SecureStore.deleteItemAsync(CHAT_KEYS.pins(chatId)),
  ]);
}

/**
 * Derives a display-safe safety number from two base64 identity sign public
 * keys, via @brnr/crypto's shared cross-platform derivation (PBKDF2-SHA256,
 * 5000 iterations) — the same function web calls, so two devices comparing a
 * conversation always see byte-identical digit groups. Returns 12 groups of
 * 5 decimal digits (60 digits total), separated by spaces, in 3 rows of 4
 * groups each.
 */
export async function computeSafetyNumber(
  keyA: string,
  keyB: string,
): Promise<string> {
  return formatSafetyNumber(computeSafetyNumberGroups(keyA, keyB));
}

/**
 * Returns the device's own identity sign public key from SecureStore.
 * Returns null if the key is not yet initialized.
 */
export async function getOwnIdentitySignPk(): Promise<string | null> {
  return SecureStore.getItemAsync(SECURE_KEYS.identitySignPkB64);
}

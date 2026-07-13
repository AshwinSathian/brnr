/**
 * One-time-prekey (OTP) pool lifecycle for the v3 4-DH X3DH upgrade (Phase
 * 3). Suite-agnostic module (like index.ts/bundleVerification.ts) — the OTP
 * pool is a per-device store, not per-suite, even though only the v3
 * handshake path consumes entries from it. Generates batches of X25519
 * keypairs, stores private keys durably in expo-secure-store keyed by
 * otpKeyId, publishes public keys via ChatEvents.OneTimePrekeysPublish, and
 * enforces delete-on-use locally the moment this device consumes its own OTP
 * as a responder — the private key must never be reused, so removal happens
 * as part of the same call that reads it, not a separate step.
 */
import type {
  ChatId,
  OneTimePrekeysPublishPayload,
  ParticipantId,
} from "@brnr/contracts";
import { ChatEvents } from "@brnr/contracts";
import * as SecureStore from "expo-secure-store";
import nacl from "tweetnacl";
import * as naclUtil from "tweetnacl-util";
import { ensureNaclPrng } from "./prng";

ensureNaclPrng();

const OTP_BATCH_SIZE = 20;
const OTP_REPLENISH_WATERMARK = 5;
const OTP_INDEX_KEY = "brnr.e2ee.otp.index";
const otpEntryKey = (otpKeyId: string): string => `brnr.e2ee.otp.entry.${otpKeyId}`;

type StoredOtp = Readonly<{
  otpKeyId: string;
  publicKeyB64: string;
  secretKeyB64: string;
}>;

type OtpIndex = Readonly<{ otpKeyIds: ReadonlyArray<string> }>;

export type OtpBatchEntry = Readonly<{ otpKeyId: string; otpPubKeyB64: string }>;
export type LocalOtpKeyPair = Readonly<{ publicKeyB64: string; secretKeyB64: string }>;

async function readIndex(): Promise<OtpIndex> {
  const raw = await SecureStore.getItemAsync(OTP_INDEX_KEY);
  if (!raw) return { otpKeyIds: [] };
  try {
    return JSON.parse(raw) as OtpIndex;
  } catch {
    return { otpKeyIds: [] };
  }
}

async function writeIndex(index: OtpIndex): Promise<void> {
  await SecureStore.setItemAsync(OTP_INDEX_KEY, JSON.stringify(index));
}

export async function localOtpCount(): Promise<number> {
  const index = await readIndex();
  return index.otpKeyIds.length;
}

async function generateAndStoreOtpBatch(count: number): Promise<OtpBatchEntry[]> {
  const index = await readIndex();
  const nextIds = [...index.otpKeyIds];
  const batch: OtpBatchEntry[] = [];

  for (let i = 0; i < count; i += 1) {
    const kp = nacl.box.keyPair();
    const publicKeyB64 = naclUtil.encodeBase64(kp.publicKey);
    // otpKeyId == the public key itself — see otpKeyIdFor()'s doc comment in
    // brnr-api/src/chat/one-time-prekey.repo.ts for why: the publish wire
    // shape (OneTimePrekeysPublishPayload) never echoes a server-assigned
    // id back to the client, so this device must be able to independently
    // derive the exact id the server will later reference via
    // handshake.recipientOtpKeyId.
    const stored: StoredOtp = {
      otpKeyId: publicKeyB64,
      publicKeyB64,
      secretKeyB64: naclUtil.encodeBase64(kp.secretKey),
    };
    await SecureStore.setItemAsync(otpEntryKey(stored.otpKeyId), JSON.stringify(stored));
    nextIds.push(stored.otpKeyId);
    batch.push({ otpKeyId: stored.otpKeyId, otpPubKeyB64: publicKeyB64 });
  }

  await writeIndex({ otpKeyIds: nextIds });
  return batch;
}

/**
 * Looks up and deletes (delete-on-use) the local secret key for a one-time
 * prekey by id. Returns null if the id is unknown (already consumed,
 * expired, or never held by this device) — callers must treat that as a
 * signal to fall back rather than throw, matching how the rest of this
 * module never blocks the surrounding handshake.
 */
export async function consumeLocalOtp(otpKeyId: string): Promise<LocalOtpKeyPair | null> {
  const raw = await SecureStore.getItemAsync(otpEntryKey(otpKeyId));
  if (!raw) return null;

  let stored: StoredOtp;
  try {
    stored = JSON.parse(raw) as StoredOtp;
  } catch {
    return null;
  }

  await SecureStore.deleteItemAsync(otpEntryKey(otpKeyId));
  const index = await readIndex();
  await writeIndex({ otpKeyIds: index.otpKeyIds.filter((id) => id !== otpKeyId) });

  return { publicKeyB64: stored.publicKeyB64, secretKeyB64: stored.secretKeyB64 };
}

export function buildOneTimePrekeysPublishPayload(
  chatId: ChatId,
  participantId: ParticipantId,
  batch: ReadonlyArray<OtpBatchEntry>,
): OneTimePrekeysPublishPayload {
  return {
    v: 1,
    chatId,
    participantId,
    otpPubKeysB64: batch.map((entry) => entry.otpPubKeyB64),
  };
}

/**
 * Publishes a fresh batch of one-time prekeys whenever the locally-tracked
 * pool has dropped below OTP_REPLENISH_WATERMARK. Deliberately uses only the
 * local count, not a server-confirmed remaining count — a client only learns
 * its own pool health when it happens to also request a bundle (RFC Open
 * Question 2), so a simple local-count watermark is the more robust signal
 * and avoids coupling replenishment to an unrelated request flow. Mirrors
 * brnr-web/src/crypto/webE2ee.ts's ensureOtpPoolReplenished exactly. Returns
 * true when a fresh batch was generated and published, false when the pool
 * was already healthy.
 */
export async function ensureOtpPoolReplenished(
  chatId: ChatId,
  participantId: ParticipantId,
  emit: (event: string, payload: OneTimePrekeysPublishPayload) => void,
): Promise<boolean> {
  const count = await localOtpCount();
  if (count >= OTP_REPLENISH_WATERMARK) return false;

  const batch = await generateAndStoreOtpBatch(OTP_BATCH_SIZE);
  if (batch.length === 0) return false;

  emit(
    ChatEvents.OneTimePrekeysPublish,
    buildOneTimePrekeysPublishPayload(chatId, participantId, batch),
  );
  return true;
}

// ── Peer OTP cache — bridges PrekeyBundleResponse handling to the initiator
// handshake path in v3/index.ts. A peer's OTP (if the server had one) is
// observed once, when its prekey bundle response arrives, and consumed at
// most once — the moment it's folded into a fresh outgoing session — so it
// can never be reused across sessions.
const peerOtpCache = new Map<string, OtpBatchEntry>();

/** Called when a PrekeyBundleResponse carries an OTP for a peer device. */
export function cachePeerOtp(peerDeviceId: string, otp: OtpBatchEntry | null): void {
  if (!otp) return;
  peerOtpCache.set(peerDeviceId, otp);
}

export function takePeerOtp(peerDeviceId: string): OtpBatchEntry | undefined {
  const otp = peerOtpCache.get(peerDeviceId);
  if (otp) peerOtpCache.delete(peerDeviceId);
  return otp;
}

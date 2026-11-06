/**
 * Signed-prekey and one-time-prekey lifecycle for BRNR clients (plan §5.5, SPEC §19.5,
 * §19.12, §19.13), shared by web and mobile. Each platform supplies a PrekeyStore.
 *
 * - SPKs rotate every 7 days; a retired SPK and its replay set are kept 48 h, then deleted.
 * - OTPs are generated per chat (the server keeps one pool per chat) when fewer than
 *   OTP_WATERMARK published to that chat can still be in its pool. Each is
 *   deleted OTP_EXPIRY_MS after upload: the server drops pool entries after 24 h and a message
 *   lives at most 24 h, plus a day of margin for clocks and latency.
 * - Unpublished OTPs are marked uploaded inside the same lock that hands them out, so two
 *   concurrent publishes never send the same OTP twice.
 * - spkId and otpId come from persisted counters and are never reused.
 */
import type { DeviceIdentityKeyPair, E2ee, KeyStore, OneTimePrekeyPair, SignedPrekeyPair } from "brnr-e2ee";
import { SPK_RETENTION_MS, SPK_ROTATION_MS } from "./session";

export const OTP_BATCH_SIZE = 20;
export const OTP_WATERMARK = 5;
/** Local OTP private keys are deleted this long after upload. */
export const OTP_EXPIRY_MS = 72 * 60 * 60 * 1000;
/** The server hands out an OTP at most this long after it was published. */
export const OTP_POOL_MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** Server cap on one OTP publish batch (ONE_TIME_PREKEYS_PUBLISH_MAX_COUNT). */
const MAX_OTPS_PER_PUBLISH = 50;

export type StoredSpk = Readonly<{ spk: SignedPrekeyPair; retiredAt: number | null }>;
/** `chatId`: the chat pool the OTP was published to (the server keeps one pool per chat). */
export type StoredOtpMeta = Readonly<{ otpId: number; uploadedAt: number | null; chatId: string | null }>;

export interface PrekeyStore extends Pick<KeyStore, "getOtp" | "deleteOtp"> {
  listSpks(): Promise<StoredSpk[]>;
  putSpk(spk: SignedPrekeyPair): Promise<void>;
  retireSpk(spkId: number, at: number): Promise<void>;
  /** Deletes the SPK private key and its replay set together (SPEC §8.6). */
  deleteSpk(spkId: number): Promise<void>;
  listOtps(): Promise<StoredOtpMeta[]>;
  putOtps(otps: OneTimePrekeyPair[]): Promise<void>;
  markOtpsUploaded(otpIds: number[], at: number, chatId: string): Promise<void>;
  /** Reserves `count` consecutive ids from a persisted counter and returns the first. */
  reserveIds(kind: "spk" | "otp", count: number): Promise<number>;
}

/** Deletes retired SPKs past retention (with their replay sets) and expired OTPs. */
export async function expirePrekeys(store: PrekeyStore, now = Date.now()): Promise<void> {
  for (const s of await store.listSpks())
    if (s.retiredAt !== null && now - s.retiredAt >= SPK_RETENTION_MS) await store.deleteSpk(s.spk.spkId);
  for (const o of await store.listOtps())
    if (o.uploadedAt !== null && now - o.uploadedAt >= OTP_EXPIRY_MS) await store.deleteOtp(o.otpId);
}

/**
 * The SPK to publish: rotated when 7 days old. Every other unretired SPK is retired on every
 * run, so a crash between creating and retiring can never leave one unretired. Read-only for
 * OTPs, so it is safe for the hello bundle.
 */
export async function currentSpk(
  e2ee: E2ee,
  device: DeviceIdentityKeyPair,
  store: PrekeyStore,
  now = Date.now(),
): Promise<SignedPrekeyPair> {
  const spks = await store.listSpks();
  let current = spks
    .filter((s) => s.retiredAt === null)
    .sort((a, b) => b.spk.spkId - a.spk.spkId)[0]?.spk;
  if (current === undefined || now - Date.parse(current.createdAt) >= SPK_ROTATION_MS) {
    current = e2ee.generateSignedPrekey(device, await store.reserveIds("spk", 1));
    await store.putSpk(current);
  }
  for (const s of spks)
    if (s.retiredAt === null && s.spk.spkId !== current.spkId) await store.retireSpk(s.spk.spkId, now);
  await expirePrekeys(store, now);
  return current;
}

/**
 * Brings the prekeys up to date for one chat and returns the SPK to publish plus the OTPs to
 * upload to that chat's pool now. A new batch is generated when fewer than OTP_WATERMARK OTPs
 * published to this chat can still be in its pool. `serverCount`, when the server told us its
 * pool size, caps that estimate: the server pops OTPs for every bundle request, which this
 * device never sees. The returned OTPs are already marked uploaded (to this chat); run under
 * one lock per device. If the publish is lost they expire unused.
 */
export async function refreshPrekeys(
  e2ee: E2ee,
  device: DeviceIdentityKeyPair,
  store: PrekeyStore,
  chatId: string,
  now = Date.now(),
  serverCount?: number,
): Promise<{ spk: SignedPrekeyPair; unpublishedOtps: OneTimePrekeyPair[] }> {
  const spk = await currentSpk(e2ee, device, store, now);
  const uploaded = (await store.listOtps()).filter(
    (o) => o.chatId === chatId && o.uploadedAt !== null && now - o.uploadedAt < OTP_POOL_MAX_AGE_MS,
  ).length;
  const live = Math.min(uploaded, serverCount ?? Infinity);
  if (live >= OTP_WATERMARK) return { spk, unpublishedOtps: [] };
  const count = Math.min(OTP_BATCH_SIZE, MAX_OTPS_PER_PUBLISH);
  const fresh = e2ee.generateOneTimePrekeys(await store.reserveIds("otp", count), count);
  await store.putOtps(fresh);
  await store.markOtpsUploaded(
    fresh.map((o) => o.otpId),
    now,
    chatId,
  );
  return { spk, unpublishedOtps: fresh };
}

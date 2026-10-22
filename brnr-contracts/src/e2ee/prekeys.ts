/**
 * Signed-prekey and one-time-prekey lifecycle for BRNR clients (plan §5.5, SPEC §19.5,
 * §19.12, §19.13), shared by web and mobile. Each platform supplies a PrekeyStore.
 *
 * - SPKs rotate every 7 days; a retired SPK and its replay set are kept 48 h, then deleted.
 * - OTPs are generated in batches when fewer than OTP_WATERMARK unexpired ones remain, and
 *   each is deleted 48 h after upload (the server drops pool entries older than 24 h, and a
 *   message lives at most 24 h, so no peer can still need it).
 * - spkId and otpId come from persisted counters and are never reused.
 */
import type { DeviceIdentityKeyPair, E2ee, KeyStore, OneTimePrekeyPair, SignedPrekeyPair } from "@brnr/e2ee";
import { SPK_RETENTION_MS, SPK_ROTATION_MS } from "./session";

export const OTP_BATCH_SIZE = 20;
export const OTP_WATERMARK = 5;
/** Local OTP private keys are deleted this long after upload. */
export const OTP_EXPIRY_MS = 48 * 60 * 60 * 1000;
/** The server hands out an OTP at most this long after it was published. */
export const OTP_POOL_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export type StoredSpk = Readonly<{ spk: SignedPrekeyPair; retiredAt: number | null }>;
export type StoredOtpMeta = Readonly<{ otpId: number; uploadedAt: number | null }>;

export interface PrekeyStore extends Pick<KeyStore, "getOtp" | "deleteOtp"> {
  listSpks(): Promise<StoredSpk[]>;
  putSpk(spk: SignedPrekeyPair): Promise<void>;
  retireSpk(spkId: number, at: number): Promise<void>;
  /** Deletes the SPK private key and its replay set together (SPEC §8.6). */
  deleteSpk(spkId: number): Promise<void>;
  listOtps(): Promise<StoredOtpMeta[]>;
  putOtps(otps: OneTimePrekeyPair[]): Promise<void>;
  markOtpsUploaded(otpIds: number[], at: number): Promise<void>;
  /** Reserves `count` consecutive ids from a persisted counter and returns the first. */
  reserveIds(kind: "spk" | "otp", count: number): Promise<number>;
}

/**
 * Brings the prekeys up to date and returns the SPK to publish plus the OTPs not yet
 * uploaded. After publishing, call `store.markOtpsUploaded`.
 */
export async function refreshPrekeys(
  e2ee: E2ee,
  device: DeviceIdentityKeyPair,
  store: PrekeyStore,
  now = Date.now(),
): Promise<{ spk: SignedPrekeyPair; unpublishedOtps: OneTimePrekeyPair[] }> {
  const spks = await store.listSpks();
  let current = spks
    .filter((s) => s.retiredAt === null)
    .sort((a, b) => b.spk.spkId - a.spk.spkId)[0]?.spk;
  if (current === undefined || now - Date.parse(current.createdAt) >= SPK_ROTATION_MS) {
    const next = e2ee.generateSignedPrekey(device, await store.reserveIds("spk", 1));
    await store.putSpk(next);
    for (const s of spks) if (s.retiredAt === null) await store.retireSpk(s.spk.spkId, now);
    current = next;
  }
  for (const s of spks)
    if (s.retiredAt !== null && now - s.retiredAt >= SPK_RETENTION_MS) await store.deleteSpk(s.spk.spkId);

  const otps = await store.listOtps();
  let live = 0;
  for (const o of otps) {
    if (o.uploadedAt !== null && now - o.uploadedAt >= OTP_EXPIRY_MS) await store.deleteOtp(o.otpId);
    else live += 1;
  }
  if (live < OTP_WATERMARK) {
    const first = await store.reserveIds("otp", OTP_BATCH_SIZE);
    await store.putOtps(e2ee.generateOneTimePrekeys(first, OTP_BATCH_SIZE));
  }
  const pending = (await store.listOtps()).filter((o) => o.uploadedAt === null).map((o) => o.otpId);
  const unpublishedOtps: OneTimePrekeyPair[] = [];
  for (const id of pending) {
    const otp = await store.getOtp(id);
    if (otp) unpublishedOtps.push(otp);
  }
  return { spk: current, unpublishedOtps };
}

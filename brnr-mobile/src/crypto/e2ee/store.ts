/**
 * Mobile KeyStore for @brnr/e2ee (SPEC §10.1, plan §8.3). There are no transactions, so it
 * follows the non-transactional order of SPEC §10.1 and plan C2/R3-5:
 *
 * 1. Session + tracker go into a two-slot encrypted file per (peer, conversation). A write
 *    goes to the slot holding the lower version, so the other slot is never touched; a read
 *    takes the highest-version slot that decrypts. No reliance on atomic rename.
 * 2. Then, under one device-global mutex, the device-level records: OTP tombstones (each
 *    naming the session version it follows) and the per-SPK replay set, each a two-slot file.
 * 3. withSession then calls deleteOtp; pendingOtpDeletes in the session stay as a backup.
 *
 * Slot format: u32be(version) ‖ nonce(24) ‖ XChaCha20-Poly1305(blob), with
 * aad = label ‖ lp(peer) ‖ lp(conversation) ‖ u32be(version) for sessions and
 * aad = label ‖ u32be(version) for device files. The wrapping key and every private key live in
 * SecureStore (WHEN_UNLOCKED_THIS_DEVICE_ONLY, each item ≤ 2 KB), so a restored file cannot be
 * read on another device. Files are excluded from backups (native module + allowBackup false).
 *
 * Durability: file writes promise no fsync. Power loss can roll a session back one version
 * (messages lost, never keys leaked), and the version-aware tombstone sweep keeps an OTP
 * whenever the session it belongs to might not be durable (plan R3-8, R4-5).
 */
import type { OneTimePrekeyPair, PutSessionOptions, SignedPrekeyPair, StoredSession } from "@brnr/e2ee";
import {
  utf8DecodeStrict,
  utf8Encode,
  type BrnrKeyStore,
  type PrekeyStore,
  type StoredOtpMeta,
  type StoredSpk,
} from "@brnr/contracts";
import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { sha256 } from "@noble/hashes/sha2.js";

/** Plain storage the store is built on; production wraps expo-file-system and SecureStore. */
export interface FileApi {
  read(name: string): Promise<Uint8Array | null>;
  write(name: string, bytes: Uint8Array): Promise<void>;
  remove(name: string): Promise<void>;
  list(): Promise<string[]>;
}
export interface SecretApi {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

/** Test-only crash points, mirroring the library's reference store (test/store.ts). */
export type CrashPoint = "put:before" | "put:after-session" | "put:mid-device" | "put:after" | "deleteOtp:before";
export class Crash extends Error {
  constructor(readonly point: CrashPoint) {
    super(`crash at ${point}`);
  }
}

/** BRNR's longest redelivery window: MESSAGE_TTL_SEC + PREKEY_TTL_SEC (plan §5.5, R5-5). */
export const REDELIVERY_WINDOW_MS = (24 * 60 + 30) * 60 * 1000;
const MAX_SECRET_BYTES = 2048;
// Hermes may lack TextDecoder; the contracts helpers fall back where it is missing.
const enc = { encode: utf8Encode };
const dec = {
  decode(b: Uint8Array): string {
    const s = utf8DecodeStrict(b);
    if (s === null) throw new Error("E2EE_STORE_CORRUPT");
    return s;
  },
};

const K = {
  wrap: "brnr.e2ee.v2.wrap",
  spkIds: "brnr.e2ee.v2.spks",
  spk: (id: number) => `brnr.e2ee.v2.spk.${id}`,
  otp: (id: number) => `brnr.e2ee.v2.otp.${id}`,
  counter: (kind: string) => `brnr.e2ee.v2.counter.${kind}`,
};
const FILE = { tombstones: "otp-tombstones", replay: "replay", markers: "deleted", index: "sessions", otpIndex: "otp-index" } as const;
type Pair = { peer: string; conv: string };

type SessionBlob = { peer: string; conv: string; serialized: string | null; tracker: string | null };
type Tombstone = { otpId: number; peer: string; conv: string; afterVersion: number; at: number };
type SpkSecret = { spk: SignedPrekeyPair; retiredAt: number | null };
type OtpSecret = { otp: OneTimePrekeyPair; uploadedAt: number | null; chatId?: string | null };

function u32(n: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n);
  return b;
}
function lp(s: string): Uint8Array {
  const b = enc.encode(s);
  const out = new Uint8Array(2 + b.length);
  new DataView(out.buffer).setUint16(0, b.length);
  out.set(b, 2);
  return out;
}
function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
function hex(b: Uint8Array): string {
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}
function unhex(s: string): Uint8Array {
  if (!/^(?:[0-9a-f]{2})*$/.test(s)) throw new Error("E2EE_STORE_KEY_INVALID");
  return Uint8Array.from(s.match(/../g) ?? [], (h) => parseInt(h, 16));
}

/** Serialises async work; used for the device-global records and per-name locks. */
class Mutex {
  private tail: Promise<unknown> = Promise.resolve();
  run<T>(fn: () => Promise<T>): Promise<T> {
    const r = this.tail.then(fn, fn);
    this.tail = r.catch(() => undefined);
    return r;
  }
}

/** Lives only in the session directory. Keychain items survive app deletion and can be restored
 *  from a backup, files cannot: a keychain without this file is a reinstall or restore. */
const SENTINEL = "container";

export class MobileKeyStore implements BrnrKeyStore, PrekeyStore {
  crashAt: CrashPoint | null = null;
  /** True when this store started a new container (first run, reinstall, restore, lost key):
   *  every keychain item from before must be discarded by the caller. */
  fresh = false;
  private readonly device = new Mutex();
  private readonly locks = new Map<string, Mutex>();

  private constructor(
    private readonly files: FileApi,
    private readonly secrets: SecretApi,
    private readonly key: Uint8Array,
    private readonly random: (n: number) => Uint8Array,
    private readonly now: () => number,
  ) {}

  /** Loads (or creates) the wrapping key. Without it, existing files are unreadable and removed. */
  static async open(
    files: FileApi,
    secrets: SecretApi,
    random: (n: number) => Uint8Array,
    now: () => number = Date.now,
  ): Promise<MobileKeyStore> {
    let raw = await secrets.get(K.wrap);
    const fresh = raw === null || (await files.read(SENTINEL)) === null;
    if (fresh) {
      for (const f of await files.list()) await files.remove(f);
      raw = hex(random(32));
      await secrets.set(K.wrap, raw);
      // The sentinel is written by markContainerReady(), only after the caller has discarded the
      // old keychain state: a crash before that leaves the container fresh on the next launch.
    }
    const key = unhex(raw!);
    if (key.length !== 32) throw new Error("E2EE_STORE_KEY_INVALID");
    const store = new MobileKeyStore(files, secrets, key, random, now);
    store.fresh = fresh;
    return store;
  }

  private crash(p: CrashPoint): void {
    if (this.crashAt === p) {
      this.crashAt = null;
      throw new Crash(p);
    }
  }

  private async setSecret(key: string, value: string): Promise<void> {
    if (enc.encode(value).length > MAX_SECRET_BYTES) throw new Error(`E2EE_SECRET_TOO_LARGE ${key}`);
    await this.secrets.set(key, value);
  }

  // ── Two-slot files ─────────────────────────────────────────────────────────

  private seal(aadOf: (v: number) => Uint8Array, version: number, plain: Uint8Array): Uint8Array {
    const nonce = this.random(24);
    const ct = xchacha20poly1305(this.key, nonce, aadOf(version)).encrypt(plain);
    return concat(u32(version), nonce, ct);
  }

  private open(aadOf: (v: number) => Uint8Array, bytes: Uint8Array | null): { version: number; plain: Uint8Array } | null {
    if (bytes === null || bytes.length < 4 + 24 + 16) return null;
    const version = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0);
    try {
      const plain = xchacha20poly1305(this.key, bytes.subarray(4, 28), aadOf(version)).decrypt(bytes.subarray(28));
      return { version, plain };
    } catch {
      return null;
    }
  }

  /** The highest-version slot of `base` that decrypts, and the slot to write next. */
  private async readSlots(
    base: string,
    aadOf: (v: number) => Uint8Array,
  ): Promise<{ best: { version: number; plain: Uint8Array } | null; nextSlot: string }> {
    const a = this.open(aadOf, await this.files.read(`${base}.A`));
    const b = this.open(aadOf, await this.files.read(`${base}.B`));
    const best = a && b ? (a.version >= b.version ? a : b) : (a ?? b);
    // Overwrite the slot that is not the best one, so the best one stays intact.
    const nextSlot = best === null || best === b ? `${base}.A` : `${base}.B`;
    return { best, nextSlot };
  }

  private sessionBase(peer: string, conv: string): string {
    return `s-${hex(sha256(enc.encode(`${peer}\u0000${conv}`)).subarray(0, 16))}`;
  }
  private sessionAad = (peer: string, conv: string) => (v: number) =>
    concat(enc.encode("brnr/session"), lp(peer), lp(conv), u32(v));
  private deviceAad = (label: string) => (v: number) => concat(enc.encode(`brnr/${label}`), u32(v));

  private async readSession(peer: string, conv: string) {
    const base = this.sessionBase(peer, conv);
    const { best, nextSlot } = await this.readSlots(base, this.sessionAad(peer, conv));
    const blob = best ? (JSON.parse(dec.decode(best.plain)) as SessionBlob) : null;
    // The aad already binds peer and conversation; this is a second, cheap check.
    if (blob && (blob.peer !== peer || blob.conv !== conv)) return { version: null, blob: null, nextSlot };
    return { version: best?.version ?? null, blob, nextSlot };
  }

  private async readDevice<T>(label: string, empty: T): Promise<{ value: T; version: number; nextSlot: string }> {
    const { best, nextSlot } = await this.readSlots(label, this.deviceAad(label));
    return {
      value: best ? (JSON.parse(dec.decode(best.plain)) as T) : empty,
      version: best?.version ?? 0,
      nextSlot,
    };
  }

  private async writeDevice<T>(label: string, mutate: (v: T) => T, empty: T): Promise<void> {
    const cur = await this.readDevice<T>(label, empty);
    const next = mutate(cur.value);
    await this.files.write(cur.nextSlot, this.seal(this.deviceAad(label), cur.version + 1, enc.encode(JSON.stringify(next))));
  }

  // ── KeyStore ───────────────────────────────────────────────────────────────

  async getSession(peer: string, conv: string): Promise<StoredSession | null> {
    const s = await this.readSession(peer, conv);
    if (s.version === null || s.blob === null) return null;
    return { serialized: s.blob.serialized, version: s.version, tracker: s.blob.tracker };
  }

  async putSession(
    peer: string,
    conv: string,
    serialized: string | null,
    expectedVersion: number | null,
    opts: PutSessionOptions = {},
  ): Promise<number> {
    const cur = await this.readSession(peer, conv);
    if (cur.version !== expectedVersion) throw new Error("version mismatch");
    this.crash("put:before");
    const version = (cur.version ?? 0) + 1;
    // The index lists every pair before its first slot exists, so listSessions never misses one.
    if (cur.version === null)
      await this.device.run(() =>
        this.writeDevice<Pair[]>(
          FILE.index,
          (ps) => (ps.some((p) => p.peer === peer && p.conv === conv) ? ps : [...ps, { peer, conv }]),
          [],
        ),
      );
    const blob: SessionBlob = {
      peer,
      conv,
      serialized: serialized ?? cur.blob?.serialized ?? null,
      tracker: opts.tracker ?? cur.blob?.tracker ?? null,
    };
    // 1. The session slot first.
    await this.files.write(cur.nextSlot, this.seal(this.sessionAad(peer, conv), version, enc.encode(JSON.stringify(blob))));
    this.crash("put:after-session");
    // 2. Device-level records, after the session, under the device-global mutex.
    const deleteOtpIds = opts.deleteOtpIds ?? [];
    const records = opts.acceptedHandshakes ?? [];
    if (deleteOtpIds.length > 0 || records.length > 0) {
      await this.device.run(async () => {
        if (deleteOtpIds.length > 0)
          await this.writeDevice<Tombstone[]>(
            FILE.tombstones,
            (ts) => [
              ...ts.filter((t) => !deleteOtpIds.includes(t.otpId)),
              ...deleteOtpIds.map((otpId) => ({ otpId, peer, conv, afterVersion: version, at: this.now() })),
            ],
            [],
          );
        this.crash("put:mid-device");
        if (records.length > 0) {
          const held = new Set(await this.spkIds());
          await this.writeDevice<Record<string, string[]>>(
            FILE.replay,
            (r) => {
              const next = { ...r };
              for (const rec of records) {
                // SPEC §10.1: a record for an SPK that is gone has nothing left to protect.
                if (!held.has(rec.spkId)) continue;
                const set = new Set(next[rec.spkId] ?? []);
                set.add(rec.hsDigest);
                next[rec.spkId] = [...set];
              }
              return next;
            },
            {},
          );
        }
      });
    }
    this.crash("put:after");
    return version;
  }

  async getSpk(spkId: number): Promise<SignedPrekeyPair | undefined> {
    const raw = await this.secrets.get(K.spk(spkId));
    return raw ? (JSON.parse(raw) as SpkSecret).spk : undefined;
  }

  async getOtp(otpId: number): Promise<OneTimePrekeyPair | undefined> {
    const raw = await this.secrets.get(K.otp(otpId));
    return raw ? (JSON.parse(raw) as OtpSecret).otp : undefined;
  }

  /** Idempotent: removes the private key, its index entry and its tombstone. */
  async deleteOtp(otpId: number): Promise<void> {
    this.crash("deleteOtp:before");
    await this.secrets.remove(K.otp(otpId));
    await this.device.run(async () => {
      const ids = await this.otpIds();
      if (ids.includes(otpId)) await this.writeDevice<number[]>(FILE.otpIndex, (v) => v.filter((i) => i !== otpId), []);
      const ts = await this.readDevice<Tombstone[]>(FILE.tombstones, []);
      if (ts.value.some((t) => t.otpId === otpId))
        await this.writeDevice<Tombstone[]>(FILE.tombstones, (v) => v.filter((t) => t.otpId !== otpId), []);
    });
  }

  async hasAcceptedHandshake(spkId: number, hsDigest: string): Promise<boolean> {
    const r = await this.readDevice<Record<string, string[]>>(FILE.replay, {});
    return r.value[spkId]?.includes(hsDigest) ?? false;
  }

  withLock<T>(conv: string, fn: () => Promise<T>): Promise<T> {
    let m = this.locks.get(conv);
    if (!m) this.locks.set(conv, (m = new Mutex()));
    return m.run(fn);
  }

  /**
   * Deletes the session and its tracker. The deletion marker is written first, so the
   * tombstone sweep knows the missing slot was deliberate (plan R5-5). The caller holds withLock.
   */
  async deleteSession(peer: string, conv: string): Promise<void> {
    await this.device.run(() =>
      this.writeDevice<Array<{ peer: string; conv: string; at: number }>>(
        FILE.markers,
        (ms) => [...ms.filter((m) => m.peer !== peer || m.conv !== conv), { peer, conv, at: this.now() }],
        [],
      ),
    );
    // Both slots are made undecryptable before either is removed. Known limit (Low): a crash
    // between the two overwrites can still leave the other slot readable, restoring the session.
    const base = this.sessionBase(peer, conv);
    await this.files.write(`${base}.A`, new Uint8Array(1));
    await this.files.write(`${base}.B`, new Uint8Array(1));
    await this.files.remove(`${base}.A`);
    await this.files.remove(`${base}.B`);
    await this.device.run(() =>
      this.writeDevice<Pair[]>(FILE.index, (ps) => ps.filter((p) => p.peer !== peer || p.conv !== conv), []),
    );
  }

  async listSessions(): Promise<Pair[]> {
    const index = (await this.readDevice<Pair[]>(FILE.index, [])).value;
    const out: Pair[] = [];
    for (const p of index) if ((await this.readSession(p.peer, p.conv)).version !== null) out.push(p);
    return out;
  }

  // ── Tombstone sweep (plan R4-5, R5-5, R6-2) ────────────────────────────────

  /**
   * Deletes an OTP named by a tombstone only when the session it follows is durable (highest
   * slot version ≥ the tombstone's), or when no slot exists for that conversation and either
   * the delete path left a marker or the tombstone is older than the redelivery window.
   * Otherwise the OTP is kept. Run at startup.
   */
  async sweepTombstones(): Promise<void> {
    const ts = (await this.readDevice<Tombstone[]>(FILE.tombstones, [])).value;
    const markers = (await this.readDevice<Array<{ peer: string; conv: string; at: number }>>(FILE.markers, [])).value;
    for (const t of ts) {
      const s = await this.readSession(t.peer, t.conv);
      const durable = s.version !== null && s.version >= t.afterVersion;
      const gone =
        s.version === null &&
        // A marker only explains a missing slot if it was written after the tombstone.
        (markers.some((m) => m.peer === t.peer && m.conv === t.conv && m.at >= t.at) ||
          this.now() - t.at > REDELIVERY_WINDOW_MS);
      if (durable || gone) await this.deleteOtp(t.otpId);
    }
    const left = (await this.readDevice<Tombstone[]>(FILE.tombstones, [])).value;
    await this.device.run(() =>
      this.writeDevice<Array<{ peer: string; conv: string; at: number }>>(
        FILE.markers,
        (ms) => ms.filter((m) => left.some((t) => t.peer === m.peer && t.conv === m.conv)),
        [],
      ),
    );
  }

  // ── PrekeyStore ────────────────────────────────────────────────────────────

  private async spkIds(): Promise<number[]> {
    return JSON.parse((await this.secrets.get(K.spkIds)) ?? "[]") as number[];
  }
  /** OTP ids live in an encrypted device file: with many chats the list outgrows SecureStore's 2 KB. */
  private async otpIds(): Promise<number[]> {
    return (await this.readDevice<number[]>(FILE.otpIndex, [])).value;
  }

  async listSpks(): Promise<StoredSpk[]> {
    const out: StoredSpk[] = [];
    for (const id of await this.spkIds()) {
      const raw = await this.secrets.get(K.spk(id));
      if (raw) out.push(JSON.parse(raw) as SpkSecret);
    }
    return out;
  }

  /** The index entry is written first, so a crash can never leave a key nothing lists. */
  async putSpk(spk: SignedPrekeyPair): Promise<void> {
    await this.device.run(async () => {
      const ids = await this.spkIds();
      if (!ids.includes(spk.spkId)) await this.setSecret(K.spkIds, JSON.stringify([...ids, spk.spkId]));
    });
    await this.setSecret(K.spk(spk.spkId), JSON.stringify({ spk, retiredAt: null } satisfies SpkSecret));
  }

  async retireSpk(spkId: number, at: number): Promise<void> {
    const raw = await this.secrets.get(K.spk(spkId));
    if (!raw) return;
    await this.setSecret(K.spk(spkId), JSON.stringify({ ...(JSON.parse(raw) as SpkSecret), retiredAt: at }));
  }

  /** The SPK private key and its replay set go together (SPEC §8.6). */
  async deleteSpk(spkId: number): Promise<void> {
    await this.device.run(async () => {
      await this.writeDevice<Record<string, string[]>>(
        FILE.replay,
        (r) => {
          const next = { ...r };
          delete next[spkId];
          return next;
        },
        {},
      );
      await this.secrets.remove(K.spk(spkId));
      await this.setSecret(K.spkIds, JSON.stringify((await this.spkIds()).filter((i) => i !== spkId)));
    });
  }

  async listOtps(): Promise<StoredOtpMeta[]> {
    const out: StoredOtpMeta[] = [];
    for (const id of await this.otpIds()) {
      const raw = await this.secrets.get(K.otp(id));
      if (raw) {
        const o = JSON.parse(raw) as OtpSecret;
        out.push({ otpId: id, uploadedAt: o.uploadedAt, chatId: o.chatId ?? null });
      }
    }
    return out;
  }

  async putOtps(otps: OneTimePrekeyPair[]): Promise<void> {
    await this.device.run(async () => {
      await this.writeDevice<number[]>(FILE.otpIndex, (v) => [...new Set([...v, ...otps.map((o) => o.otpId)])], []);
    });
    for (const otp of otps) await this.setSecret(K.otp(otp.otpId), JSON.stringify({ otp, uploadedAt: null } satisfies OtpSecret));
  }

  async markOtpsUploaded(otpIds: number[], at: number, chatId: string): Promise<void> {
    for (const id of otpIds) {
      const raw = await this.secrets.get(K.otp(id));
      if (!raw) continue;
      const s = JSON.parse(raw) as OtpSecret;
      if (s.uploadedAt === null) await this.setSecret(K.otp(id), JSON.stringify({ ...s, uploadedAt: at, chatId }));
    }
  }

  async reserveIds(kind: "spk" | "otp", count: number): Promise<number> {
    return this.device.run(async () => {
      const first = Number((await this.secrets.get(K.counter(kind))) ?? "1");
      await this.setSecret(K.counter(kind), String(first + count));
      return first;
    });
  }

  /** Marks the container as set up. Call after discarding the keychain state of a fresh one. */
  async markContainerReady(): Promise<void> {
    await this.files.write(SENTINEL, new Uint8Array([1]));
    this.fresh = false;
  }

  /** Removes every file and the keys this store owns (identity change, panic wipe of keys). */
  async clearAll(): Promise<void> {
    const spkIds = await this.spkIds();
    let otpIds = await this.otpIds();
    // A fresh container has lost the file index; the surviving counters bound every id used.
    if (this.fresh) {
      const upTo = Number((await this.secrets.get(K.counter("otp"))) ?? "1");
      otpIds = Array.from({ length: Math.max(0, upTo - 1) }, (_, i) => i + 1);
    }
    for (const id of spkIds) await this.secrets.remove(K.spk(id));
    for (const id of otpIds) await this.secrets.remove(K.otp(id));
    await this.secrets.remove(K.spkIds);
    for (const f of await this.files.list()) if (f !== SENTINEL) await this.files.remove(f);
    // Counters are kept: ids are never reused on this device (SPEC §19.12).
  }
}

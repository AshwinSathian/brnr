/**
 * IndexedDB KeyStore for brnr-e2ee (SPEC §10.1, plan §8.3).
 *
 * putSession applies the session, its tracker and replay records in one
 * readwrite transaction, so a crash either keeps everything or nothing. withLock uses
 * navigator.locks, which also serialises other tabs of the same origin; where it is missing
 * an in-tab mutex is used and putSession's version check still rejects a forked write.
 */
import type { PutSessionOptions, SignedPrekeyPair, StoredSession } from "brnr-e2ee";
import type { BrnrKeyStore, PrekeyStore } from "@brnr/contracts";

export const DB_NAME = "brnr-e2ee-v2";
const DB_VERSION = 1;
const S = { kv: "kv", sessions: "sessions", spks: "spks", replay: "replay" } as const;

type SessionRow = StoredSession & { peer: string; conv: string };
type SpkRow = { spk: SignedPrekeyPair };

export function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? new Error("IndexedDB request failed"));
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
  });
}

/**
 * Opens (or, with `create`, makes) a key database. Every connection closes itself when another
 * tab deletes the database, so a delete is never blocked by an idle tab (COR-5). Without
 * `create`, a missing database is never made: a late read after forgetChat can't bring an
 * empty one back under the chat's name.
 */
export function openE2eeDb(
  name = DB_NAME,
  opts: { create?: boolean; onClose?: () => void } = {},
): Promise<IDBDatabase> {
  const create = opts.create ?? true;
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(name, DB_VERSION);
    r.onupgradeneeded = (e) => {
      if (!create && e.oldVersion === 0) return r.transaction?.abort();
      const db = r.result;
      for (const s of Object.values(S)) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s);
    };
    r.onsuccess = () => {
      const db = r.result;
      db.onversionchange = () => {
        db.close();
        opts.onClose?.();
      };
      resolve(db);
    };
    r.onerror = () => {
      reject(!create && r.error?.name === "AbortError" ? new Error("NO_CHAT_IDENTITY") : (r.error ?? new Error("IndexedDB open failed")));
    };
  });
}

const sessionKey = (peer: string, conv: string) => `${peer}|${conv}`;

export class WebKeyStore implements BrnrKeyStore, PrekeyStore {
  private tabLocks = new Map<string, Promise<unknown>>();

  constructor(private readonly db: IDBDatabase) {}

  /** A no-op seam where the crash-injection tests stop a write (store.test.ts). */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  protected checkpoint(_point: string, _tx?: IDBTransaction): void {}

  private tx(stores: string[], mode: IDBTransactionMode = "readonly"): IDBTransaction {
    return this.db.transaction(stores, mode);
  }

  // ── KeyStore ───────────────────────────────────────────────────────────────

  async getSession(peer: string, conv: string): Promise<StoredSession | null> {
    const row = (await req(this.tx([S.sessions]).objectStore(S.sessions).get(sessionKey(peer, conv)))) as
      | SessionRow
      | undefined;
    return row ? { serialized: row.serialized, version: row.version, tracker: row.tracker } : null;
  }

  async putSession(
    peer: string,
    conv: string,
    serialized: string | null,
    expectedVersion: number | null,
    opts: PutSessionOptions = {},
  ): Promise<number> {
    this.checkpoint("put:before");
    const tx = this.tx([S.sessions, S.replay, S.spks], "readwrite");
    const committed = done(tx);
    const sessions = tx.objectStore(S.sessions);
    const key = sessionKey(peer, conv);
    let version: number;
    try {
      const cur = (await req(sessions.get(key))) as SessionRow | undefined;
      if ((cur?.version ?? null) !== expectedVersion) throw new Error("version mismatch");
      version = (cur?.version ?? 0) + 1;
      const row: SessionRow = {
        peer,
        conv,
        serialized: serialized ?? cur?.serialized ?? null,
        version,
        tracker: opts.tracker ?? cur?.tracker ?? null,
      };
      await req(sessions.put(row, key));
      this.checkpoint("put:mid-tx", tx);
      for (const r of opts.acceptedHandshakes ?? []) {
        // SPEC §10.1: a record for an SPK that is gone has nothing left to protect.
        if ((await req(tx.objectStore(S.spks).getKey(r.spkId))) === undefined) continue;
        await req(tx.objectStore(S.replay).put(r.spkId, [r.spkId, r.hsDigest]));
      }
    } catch (err) {
      try {
        tx.abort();
      } catch {
        // already finished
      }
      await committed.catch(() => undefined);
      throw err;
    }
    await committed;
    this.checkpoint("put:after");
    return version;
  }

  async getSpk(spkId: number): Promise<SignedPrekeyPair | undefined> {
    const row = (await req(this.tx([S.spks]).objectStore(S.spks).get(spkId))) as SpkRow | undefined;
    return row?.spk;
  }

  // There are no one-time prekeys; the 1.x KeyStore type still asks for these two.
  getOtp(): Promise<undefined> {
    return Promise.resolve(undefined);
  }

  deleteOtp(): Promise<void> {
    return Promise.resolve();
  }

  async hasAcceptedHandshake(spkId: number, hsDigest: string): Promise<boolean> {
    const k = await req(this.tx([S.replay]).objectStore(S.replay).getKey([spkId, hsDigest]));
    return k !== undefined;
  }

  withLock<T>(conv: string, fn: () => Promise<T>): Promise<T> {
    const name = `brnr-e2ee:${conv}`;
    if (typeof navigator !== "undefined" && navigator.locks?.request)
      return navigator.locks.request(name, fn);
    const prev = this.tabLocks.get(name) ?? Promise.resolve();
    const run = prev.then(fn, fn);
    this.tabLocks.set(
      name,
      run.catch(() => undefined),
    );
    return run;
  }

  /** Deletes the session and its tracker (one row). The caller holds withLock. */
  async deleteSession(peer: string, conv: string): Promise<void> {
    const tx = this.tx([S.sessions], "readwrite");
    tx.objectStore(S.sessions).delete(sessionKey(peer, conv));
    await done(tx);
  }

  /** Every stored (peer, conversation) pair. */
  async listSessions(): Promise<Array<{ peer: string; conv: string }>> {
    const rows = (await req(this.tx([S.sessions]).objectStore(S.sessions).getAll())) as SessionRow[];
    return rows.map((r) => ({ peer: r.peer, conv: r.conv }));
  }

  // ── PrekeyStore ────────────────────────────────────────────────────────────

  async putSpk(spk: SignedPrekeyPair): Promise<void> {
    const tx = this.tx([S.spks], "readwrite");
    tx.objectStore(S.spks).put({ spk } satisfies SpkRow, spk.spkId);
    await done(tx);
  }

  // ── Small values (identity, pins) ──────────────────────────────────────────

  async getValue<T>(key: string): Promise<T | undefined> {
    return (await req(this.tx([S.kv]).objectStore(S.kv).get(key))) as T | undefined;
  }

  async setValue(key: string, value: unknown): Promise<void> {
    const tx = this.tx([S.kv], "readwrite");
    tx.objectStore(S.kv).put(value, key);
    await done(tx);
  }

  close(): void {
    this.db.close();
  }

  async deleteValue(key: string): Promise<void> {
    const tx = this.tx([S.kv], "readwrite");
    tx.objectStore(S.kv).delete(key);
    await done(tx);
  }
}


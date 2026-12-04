/**
 * IndexedDB KeyStore for brnr-e2ee (SPEC §10).
 *
 * putSession writes the session and deletes the prekeys it consumed in one readwrite
 * transaction, so a crash either keeps both or neither. withLock uses navigator.locks, which
 * also serialises other tabs of the same origin; where it is missing an in-tab mutex is used
 * and putSession's version check still rejects a forked write.
 */
import type { KeyStore, Prekey, PutSessionOptions, StoredSession } from "brnr-e2ee";

/** Each chat's database is `brnr-chat:<dbId>` (ZSEC-2: the name never shows the code). */
export const DB_PREFIX = "brnr-chat";
const DB_VERSION = 1;
const S = { kv: "kv", sessions: "sessions", prekeys: "prekeys" } as const;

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
export function openE2eeDb(name: string, opts: { create?: boolean; onClose?: () => void } = {}): Promise<IDBDatabase> {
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

export class WebKeyStore implements KeyStore {
  private tabLocks = new Map<string, Promise<unknown>>();

  constructor(private readonly db: IDBDatabase) {}

  /** A no-op seam where the crash-injection tests stop a write (store.test.ts). */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  protected checkpoint(_point: string, _tx?: IDBTransaction): void {}

  private tx(stores: string[], mode: IDBTransactionMode = "readonly"): IDBTransaction {
    return this.db.transaction(stores, mode);
  }

  // ── KeyStore ───────────────────────────────────────────────────────────────

  async getSession(conv: string): Promise<StoredSession | null> {
    const row = (await req(this.tx([S.sessions]).objectStore(S.sessions).get(conv))) as StoredSession | undefined;
    return row ? { serialized: row.serialized, version: row.version } : null;
  }

  async putSession(conv: string, serialized: string, expectedVersion: number | null, opts: PutSessionOptions = {}): Promise<number> {
    this.checkpoint("put:before");
    const tx = this.tx([S.sessions, S.prekeys], "readwrite");
    const committed = done(tx);
    const sessions = tx.objectStore(S.sessions);
    let version: number;
    try {
      const cur = (await req(sessions.get(conv))) as StoredSession | undefined;
      if ((cur?.version ?? null) !== expectedVersion) throw new Error("version mismatch");
      version = (cur?.version ?? 0) + 1;
      await req(sessions.put({ serialized, version } satisfies StoredSession, conv));
      this.checkpoint("put:mid-tx", tx);
      for (const id of opts.deletePrekeyIds ?? []) await req(tx.objectStore(S.prekeys).delete(id));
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

  async deleteSession(conv: string, expectedVersion: number): Promise<void> {
    const tx = this.tx([S.sessions], "readwrite");
    const committed = done(tx);
    const sessions = tx.objectStore(S.sessions);
    const cur = (await req(sessions.get(conv))) as StoredSession | undefined;
    if (cur?.version !== expectedVersion) {
      tx.abort();
      await committed.catch(() => undefined);
      throw new Error("version mismatch");
    }
    sessions.delete(conv);
    await committed;
  }

  /**
   * The session, one prekey and one kv value, read in one transaction. Separate reads can
   * straddle an accept's commit: the session read before it, the prekey after it deleted the
   * prekey, which looks like a chat that can never connect.
   */
  async snapshot<T>(conv: string, prekeyId: number, key: string): Promise<{ session: StoredSession | null; prekey: Prekey | undefined; value: T | undefined }> {
    const tx = this.tx([S.sessions, S.prekeys, S.kv]);
    const [row, prekey, value] = await Promise.all([
      req(tx.objectStore(S.sessions).get(conv)) as Promise<StoredSession | undefined>,
      req(tx.objectStore(S.prekeys).get(prekeyId)) as Promise<Prekey | undefined>,
      req(tx.objectStore(S.kv).get(key)) as Promise<T | undefined>,
    ]);
    return { session: row ? { serialized: row.serialized, version: row.version } : null, prekey, value };
  }

  async getPrekey(prekeyId: number): Promise<Prekey | undefined> {
    return (await req(this.tx([S.prekeys]).objectStore(S.prekeys).get(prekeyId))) as Prekey | undefined;
  }

  async putPrekey(prekey: Prekey): Promise<void> {
    const tx = this.tx([S.prekeys], "readwrite");
    tx.objectStore(S.prekeys).put(prekey, prekey.prekeyId);
    await done(tx);
  }

  async deletePrekey(prekeyId: number): Promise<void> {
    const tx = this.tx([S.prekeys], "readwrite");
    tx.objectStore(S.prekeys).delete(prekeyId);
    await done(tx);
  }

  withLock<T>(conv: string, fn: () => Promise<T>): Promise<T> {
    const name = `brnr-e2ee:${conv}`;
    if (typeof navigator !== "undefined" && navigator.locks?.request) return navigator.locks.request(name, fn);
    const prev = this.tabLocks.get(name) ?? Promise.resolve();
    const run = prev.then(fn, fn);
    this.tabLocks.set(
      name,
      run.catch(() => undefined),
    );
    return run;
  }

  // ── Small values (identity, pending invite, verified mark) ─────────────────

  async getValue<T>(key: string): Promise<T | undefined> {
    return (await req(this.tx([S.kv]).objectStore(S.kv).get(key))) as T | undefined;
  }

  async setValue(key: string, value: unknown): Promise<void> {
    const tx = this.tx([S.kv], "readwrite");
    tx.objectStore(S.kv).put(value, key);
    await done(tx);
  }

  async deleteValue(key: string): Promise<void> {
    const tx = this.tx([S.kv], "readwrite");
    tx.objectStore(S.kv).delete(key);
    await done(tx);
  }

  close(): void {
    this.db.close();
  }
}

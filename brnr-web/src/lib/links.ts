/**
 * This browser's own drops and the knocks it has taken (docs/plans/drops/PLAN.md), in one small
 * IndexedDB database. Contact-link keys live here and nowhere else: clearing site data closes the
 * door on every link (a passkey backup is the planned fix). A knock holds a chat's invite until
 * its owner opens it, at most one day, the longest any chat lives.
 */
import type { KnockPayload } from "@brnr/contracts";
import type { OwnedDrop } from "../api/drops";

/** Named so crypto/e2ee's sweep of old `brnr-*` databases keeps it. */
export const LINKS_DB = "brnr-links";
const DB = LINKS_DB;
const LINKS = "links";
const KNOCKS = "knocks";
const PENDING = "pending";
const VAULT = "vault";
const DAY_MS = 86_400_000;

export type StoredKnock = Readonly<{ id: string; dropId: string; at: number; payload: KnockPayload }>;
/** A visitor's chat that still has to knock on a contact link, once its invite exists. */
export type PendingKnock = Readonly<{ chatId: string; dropId: string; pk: string; note: string }>;

let opening: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  return (opening ??= new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 2);
    r.onupgradeneeded = () => {
      for (const [name, key] of [[LINKS, "dropId"], [KNOCKS, "id"], [PENDING, "chatId"], [VAULT, "id"]] as const)
        if (!r.result.objectStoreNames.contains(name)) r.result.createObjectStore(name, { keyPath: key });
    };
    r.onsuccess = () => {
      r.result.onversionchange = () => {
        r.result.close();
        opening = null;
      };
      resolve(r.result);
    };
    r.onerror = () => {
      opening = null;
      reject(r.error ?? new Error("IndexedDB open failed"));
    };
  }));
}

async function run<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const tx = (await db()).transaction(store, mode);
  const req = fn(tx.objectStore(store));
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve(req ? req.result : undefined);
    tx.onabort = tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
  });
}

const all = async <T>(store: string): Promise<T[]> => (await run<T[]>(store, "readonly", (s) => s.getAll())) ?? [];

export const listLinks = () => all<OwnedDrop>(LINKS).then((l) => l.sort((a, b) => b.createdAt - a.createdAt));
export const saveLink = (d: OwnedDrop) => run(LINKS, "readwrite", (s) => s.put(d)).then(() => undefined);
export const forgetLink = (dropId: string) => run(LINKS, "readwrite", (s) => s.delete(dropId)).then(() => undefined);

/** Knocks taken from the server and not yet opened, newest first; ones older than a day are dropped. */
export async function listKnocks(now = Date.now()): Promise<StoredKnock[]> {
  const knocks = await all<StoredKnock>(KNOCKS);
  const stale = knocks.filter((k) => now - k.at >= DAY_MS);
  if (stale.length) await run(KNOCKS, "readwrite", (s) => void stale.forEach((k) => s.delete(k.id)));
  return knocks.filter((k) => now - k.at < DAY_MS).sort((a, b) => b.at - a.at);
}
export const saveKnocks = (knocks: StoredKnock[]) => run(KNOCKS, "readwrite", (s) => void knocks.forEach((k) => s.put(k))).then(() => undefined);
export const forgetKnock = (id: string) => run(KNOCKS, "readwrite", (s) => s.delete(id)).then(() => undefined);

/** This browser's passkey backup: the vault's id, owner secret and key (lib/backup.ts). */
export type StoredVault = Readonly<{ dropId: string; ownerSecret: string; key: string }>;
export const getVault = () => run<(StoredVault & { id: string }) | undefined>(VAULT, "readonly", (s) => s.get("vault"));
export const saveVault = (v: StoredVault) => run(VAULT, "readwrite", (s) => s.put({ id: "vault", ...v })).then(() => undefined);
export const forgetVault = () => run(VAULT, "readwrite", (s) => s.delete("vault")).then(() => undefined);

export const savePending = (p: PendingKnock) => run(PENDING, "readwrite", (s) => s.put(p)).then(() => undefined);
export const getPending = (chatId: string) => run<PendingKnock | undefined>(PENDING, "readonly", (s) => s.get(chatId));
export const forgetPending = (chatId: string) => run(PENDING, "readwrite", (s) => s.delete(chatId)).then(() => undefined);

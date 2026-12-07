import {
  aliasLink,
  noteLink,
  requestLink,
  secretHash,
  DROP_TAKE_MANY_MAX,
  type DropKind,
  type DropTakeManyEntry,
  type DropManageOp,
  type DropStatusDto,
  type DropTakeDto,
  type DropTakeOptions,
  type DropTtlOption,
} from "@brnr/contracts";
import { encryptNote, newDropId, newKeyPair, newSecret } from "@brnr/contracts/seal";
import { apiPost } from "./client";

/**
 * Drops (docs/plans/drops/PLAN.md): request links, one-time notes and contact links. The drop id
 * rides in POST bodies and the link's fragment only; keys never leave this browser.
 */

export type OwnedDrop = Readonly<{
  dropId: string;
  kind: DropKind;
  ownerSecret: string;
  /** Requests and contact links: the key their items are sealed to. */
  sk?: string;
  pk?: string;
  /** The link to hand out. A note's carries its key, so it isn't kept after it is shown. */
  link: string;
  label: string;
  createdAt: number;
}>;

async function create(kind: DropKind, extra: { ttl?: DropTtlOption; note?: string }, dropId = newDropId()) {
  const ownerSecret = newSecret();
  await apiPost("drops", { kind, dropId, ownerSecretHash: await secretHash(ownerSecret), ...extra });
  return { dropId, ownerSecret };
}

export async function createRequest(label: string, ttl: DropTtlOption): Promise<OwnedDrop> {
  const { sk, pk } = newKeyPair();
  const { dropId, ownerSecret } = await create("request", { ttl });
  return { dropId, kind: "request", ownerSecret, sk, pk, link: requestLink(location.origin, dropId, pk, label), label, createdAt: Date.now() };
}

export async function createNote(text: string, ttl: DropTtlOption): Promise<OwnedDrop> {
  const dropId = newDropId();
  const { key, ciphertext } = encryptNote(text, dropId);
  const { ownerSecret } = await create("note", { ttl, note: ciphertext }, dropId);
  return { dropId, kind: "note", ownerSecret, link: noteLink(location.origin, dropId, key), label: "", createdAt: Date.now() };
}

export async function createAlias(label: string): Promise<OwnedDrop> {
  const { sk, pk } = newKeyPair();
  const { dropId, ownerSecret } = await create("alias", {});
  return { dropId, kind: "alias", ownerSecret, sk, pk, link: aliasLink(location.origin, dropId, pk), label, createdAt: Date.now() };
}

/** A passkey backup's vault; its id and secret come from the passkey, so a retry finds it there (409). */
export async function createVault(v: { dropId: string; ownerSecret: string }): Promise<void> {
  try {
    await apiPost("drops", { kind: "vault", dropId: v.dropId, ownerSecretHash: await secretHash(v.ownerSecret) });
  } catch (err) {
    if ((err as { code?: string }).code !== "EXISTS") throw err;
  }
}
export const saveVaultItem = (v: { dropId: string; ownerSecret: string }, sealed: string) =>
  apiPost<DropStatusDto>("drops/save", { dropId: v.dropId, ownerSecret: v.ownerSecret, sealed });

export const dropStatus = (dropId: string) => apiPost<DropStatusDto>("drops/status", { dropId });
export const putAnswer = (dropId: string, sealed: string) => apiPost<{ ok: true }>("drops/put", { dropId, sealed });
export const readNote = (dropId: string) => apiPost<{ note: string }>("drops/read", { dropId });
type Owned = Pick<OwnedDrop, "dropId" | "ownerSecret">;
/** A drop's items. With keep they stay on BRNR until acked, so a lost response loses nothing. */
export const takeItems = (d: Owned, opts: DropTakeOptions = {}) =>
  apiPost<DropTakeDto>("drops/take", { dropId: d.dropId, ownerSecret: d.ownerSecret, ...opts });
/** Many drops' takes, 20 to a request, so a page with many links stays inside the per-IP limit. */
export async function takeMany(drops: (Owned & DropTakeOptions)[]): Promise<DropTakeManyEntry[]> {
  const out: DropTakeManyEntry[] = [];
  for (let i = 0; i < drops.length; i += DROP_TAKE_MANY_MAX) {
    const chunk = drops.slice(i, i + DROP_TAKE_MANY_MAX).map(({ dropId, ownerSecret, keep, ack }) => ({ dropId, ownerSecret, ...(keep ? { keep } : {}), ...(ack?.length ? { ack } : {}) }));
    out.push(...(await apiPost<{ drops: DropTakeManyEntry[] }>("drops/take-many", { drops: chunk })).drops);
  }
  return out;
}
export const manageDrop = (d: Pick<OwnedDrop, "dropId" | "ownerSecret">, op: DropManageOp, endpoint?: string) =>
  apiPost<DropStatusDto>("drops/manage", { dropId: d.dropId, ownerSecret: d.ownerSecret, op, ...(endpoint ? { endpoint } : {}) });
export const knock = (body: { dropId: string; sealed: string; code: string; seatSecret: string }) => apiPost<{ ok: true }>("drops/knock", body);

/** The VAPID public key, or null while BRNR has push off. */
export async function pushKey(): Promise<string | null> {
  try {
    const r = await fetch("/v1/push/key", { signal: AbortSignal.timeout(10_000) });
    return r.ok ? ((await r.json()) as { publicKey: string }).publicKey : null;
  } catch {
    return null;
  }
}

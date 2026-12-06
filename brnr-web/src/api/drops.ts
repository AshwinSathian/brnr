import {
  aliasLink,
  noteLink,
  requestLink,
  secretHash,
  type DropKind,
  type DropManageOp,
  type DropStatusDto,
  type DropTakeDto,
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

export const dropStatus = (dropId: string) => apiPost<DropStatusDto>("drops/status", { dropId });
export const putAnswer = (dropId: string, sealed: string) => apiPost<{ ok: true }>("drops/put", { dropId, sealed });
export const readNote = (dropId: string) => apiPost<{ note: string }>("drops/read", { dropId });
export const takeItems = (d: Pick<OwnedDrop, "dropId" | "ownerSecret">) =>
  apiPost<DropTakeDto>("drops/take", { dropId: d.dropId, ownerSecret: d.ownerSecret });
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

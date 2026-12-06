/**
 * Passkey backup of contact links (docs/plans/drops/PLAN.md, "Passkey backup"). A passkey's PRF
 * output, evaluated with a fixed salt, gives a vault id, owner secret and key (vaultFrom). The
 * links' keys are sealed with that key and kept in a `vault` drop. Any device the passkey syncs to
 * gets the same PRF output, and so finds and opens the same vault. The server never sees a key.
 */
import { DROP_ID_REGEX, DROP_SECRET_REGEX, aliasLink } from "@brnr/contracts";
import { VAULT_PRF_SALT, openVault, publicKeyOf, sealVault, vaultFrom } from "@brnr/contracts/seal";
import { createVault, saveVaultItem, takeItems, type OwnedDrop } from "../api/drops";
import { getVault, listLinks, saveLink, saveVault, type StoredVault } from "./links";

type PrfResults = { prf?: { enabled?: boolean; results?: { first?: BufferSource } } };
type BackedUpLink = { dropId: string; ownerSecret: string; sk: string; label: string; createdAt: number };

/** What went wrong, in terms the page can word: no PRF on this passkey, no vault for it, or cancelled. */
export class BackupError extends Error {
  constructor(readonly reason: "unsupported" | "none" | "cancelled") {
    super(reason);
  }
}

export const passkeysSupported = () => typeof window !== "undefined" && "PublicKeyCredential" in window && window.isSecureContext;

const random = (n: number) => crypto.getRandomValues(new Uint8Array(new ArrayBuffer(n)));
const prfInput = { prf: { eval: { first: VAULT_PRF_SALT } } } as AuthenticationExtensionsClientInputs;

function bytes(b: BufferSource | undefined): Uint8Array | null {
  if (!b) return null;
  return b instanceof ArrayBuffer ? new Uint8Array(b) : new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
}

async function ask<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    // NotAllowedError covers a cancelled sheet and a timed-out one alike.
    if ((err as { name?: string }).name === "NotAllowedError") throw new BackupError("cancelled");
    throw err;
  }
}

/** The PRF output of a passkey for this site: the one given, or any the person picks. */
async function prfOf(credentialId?: ArrayBuffer): Promise<Uint8Array> {
  const cred = (await ask(() =>
    navigator.credentials.get({
      publicKey: {
        challenge: random(32),
        userVerification: "required",
        ...(credentialId ? { allowCredentials: [{ type: "public-key", id: credentialId }] } : {}),
        extensions: prfInput,
      },
    }),
  )) as PublicKeyCredential | null;
  const out = bytes((cred?.getClientExtensionResults() as PrfResults).prf?.results?.first);
  if (!out) throw new BackupError("unsupported");
  return out;
}

async function newPasskeyPrf(): Promise<Uint8Array> {
  const cred = (await ask(() =>
    navigator.credentials.create({
      publicKey: {
        rp: { name: "BRNR" },
        user: { id: random(16), name: "BRNR contact links", displayName: "BRNR contact links" },
        challenge: random(32),
        pubKeyCredParams: [
          { type: "public-key", alg: -7 },
          { type: "public-key", alg: -257 },
        ],
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
        extensions: prfInput,
      },
    }),
  )) as PublicKeyCredential | null;
  if (!cred) throw new BackupError("cancelled");
  const prf = (cred.getClientExtensionResults() as PrfResults).prf;
  const first = bytes(prf?.results?.first);
  if (first) return first;
  // Most authenticators give PRF output only on sign-in: ask once more, for this passkey.
  if (prf?.enabled) return prfOf(cred.rawId);
  throw new BackupError("unsupported");
}

/**
 * Adds this browser's contact links to the vault and takes out `closed` ones. No vault, nothing
 * to do. Merging keeps links another device with the same passkey added.
 */
export async function syncBackup(closed: string[] = []): Promise<void> {
  const v = await getVault();
  if (!v) return;
  await writeVault(v, closed);
}

/** The vault's links, or null when it has none this key opens; throws BackupError("none") on 403. */
async function readVault(v: StoredVault): Promise<BackedUpLink[] | null> {
  let sealed: string | undefined;
  try {
    sealed = (await takeItems(v)).items[0]?.sealed;
  } catch (err) {
    // 403: no vault for this passkey (never made, or idle past 30 days).
    if ((err as { status?: number }).status === 403) throw new BackupError("none");
    throw err;
  }
  const parsed = parseJson(sealed ? openVault(v.key, sealed, v.dropId) : null) as { v?: number; links?: unknown } | null;
  return parsed?.v === 1 && Array.isArray(parsed.links) ? parsed.links.filter(isBackedUp) : null;
}

async function writeVault(v: StoredVault, closed: string[] = []): Promise<void> {
  const merged = new Map<string, BackedUpLink>();
  for (const l of (await readVault(v)) ?? []) merged.set(l.dropId, l);
  for (const l of await listLinks())
    if (l.kind === "alias" && l.sk) merged.set(l.dropId, { dropId: l.dropId, ownerSecret: l.ownerSecret, sk: l.sk, label: l.label, createdAt: l.createdAt });
  for (const id of closed) merged.delete(id);
  await saveVaultItem(v, sealVault(v.key, JSON.stringify({ v: 1, links: [...merged.values()] }), v.dropId));
}

/** Makes a passkey and backs this browser's contact links up to it. */
export async function startBackup(): Promise<void> {
  const v = vaultFrom(await newPasskeyPrf());
  await createVault(v);
  await saveVault(v);
  await writeVault(v);
}

function isBackedUp(x: unknown): x is BackedUpLink {
  const l = x as Partial<BackedUpLink> | null;
  return (
    !!l &&
    typeof l.dropId === "string" && DROP_ID_REGEX.test(l.dropId) &&
    typeof l.ownerSecret === "string" && DROP_SECRET_REGEX.test(l.ownerSecret) &&
    typeof l.sk === "string" && DROP_SECRET_REGEX.test(l.sk) &&
    typeof l.label === "string" && typeof l.createdAt === "number"
  );
}

/** JSON from opened text, or null for none or a parse failure. */
export function parseJson(text: string | null): unknown {
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

/** Restores the contact links a passkey backed up; returns how many were added here. */
export async function restoreBackup(): Promise<number> {
  const v = vaultFrom(await prfOf());
  const entries = await readVault(v);
  if (!entries) throw new BackupError("none");
  const have = new Set((await listLinks()).map((l) => l.dropId));
  let added = 0;
  for (const e of entries) {
    if (have.has(e.dropId)) continue;
    // The link is rebuilt from its key, never taken from the backup as text.
    const pk = publicKeyOf(e.sk);
    const d: OwnedDrop = { dropId: e.dropId, kind: "alias", ownerSecret: e.ownerSecret, sk: e.sk, pk, link: aliasLink(location.origin, e.dropId, pk), label: e.label.slice(0, 80), createdAt: e.createdAt };
    await saveLink(d);
    added++;
  }
  await saveVault(v);
  // This browser's own links join the backup too.
  await writeVault(v);
  return added;
}

export const hasBackup = async (): Promise<boolean> => !!(await getVault());

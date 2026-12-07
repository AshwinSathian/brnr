/**
 * Drops (docs/plans/drops/PLAN.md): request links, one-time notes and contact links, on one
 * server primitive. The crypto lives in ./seal (ESM only); this file is shared with the Worker.
 */

export const DROP_KINDS = ["request", "note", "alias", "vault"] as const;
export type DropKind = (typeof DROP_KINDS)[number];
/** Requests and notes live for a chosen ttl; contact links and vaults until 30 days idle. */
export const dropHasTtl = (kind: DropKind): boolean => kind === "request" || kind === "note";

/** 16 random bytes, base64url without padding. */
export const DROP_ID_REGEX = /^[A-Za-z0-9_-]{22}$/;
/** An owner secret or a note key: 32 random bytes, base64url without padding. */
export const DROP_SECRET_REGEX = /^[A-Za-z0-9_-]{43}$/;

/** How long a request or note lives. Contact links live past their owner's last visit instead. */
export const DROP_TTL_OPTIONS = ["10m", "1h", "24h"] as const;
export type DropTtlOption = (typeof DROP_TTL_OPTIONS)[number];
export const DROP_TTL_MS: Readonly<Record<DropTtlOption, number>> = {
  "10m": 600_000,
  "1h": 3_600_000,
  "24h": 86_400_000,
};

/** A contact link closes this long after its owner last took or managed it. */
export const ALIAS_IDLE_MS = 30 * 86_400_000;
/** Knocks a contact link holds until its owner takes them. */
export const ALIAS_MAX_PENDING = 20;
/** Knocks a contact link accepts an hour. */
export const ALIAS_KNOCKS_PER_HOUR = 10;
/** Push subscriptions per contact link (one per device, in practice). */
export const ALIAS_MAX_PUSH = 5;

/** A sealed item or note ciphertext, in base64url characters. Holds about 8 KiB of text. */
export const DROP_MAX_SEALED_CHARS = 12 * 1024;
/** The most text a request answer or a note may carry, in characters. */
export const DROP_MAX_TEXT = 8000;
/** A label shown on a request link, in characters. Display only, from whoever made the link. */
export const DROP_LABEL_MAX = 80;

/** `filled`: a request holds its one item; `done`: its owner took it. */
export type DropState = "open" | "filled" | "done" | "paused" | "gone";

export type CreateDropDto = Readonly<{
  kind: DropKind;
  dropId: string;
  /** SHA-256 hex of the owner secret. */
  ownerSecretHash: string;
  /** Requests and notes. */
  ttl?: DropTtlOption;
  /** Notes only: the ciphertext. */
  note?: string;
}>;

export type DropStatusDto = Readonly<{ kind: DropKind; state: DropState; expiresAt: number }>;

export type DropItem = Readonly<{ id: string; at: number; sealed: string }>;
export type DropTakeDto = Readonly<{ state: DropState; expiresAt: number; items: DropItem[] }>;
/**
 * A take's options. `ack` deletes items the owner already holds, before anything is handed over;
 * `keep` hands items over without deleting them, so a lost response loses nothing. A client that
 * keeps acks once the items are safe; a request with its answer acked is done.
 */
export type DropTakeOptions = Readonly<{ keep?: boolean; ack?: readonly string[] }>;
/** Item ids are UUIDs; an ack names at most as many as a drop can hold. */
export const DROP_ITEM_ID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** `/v1/drops/take-many`: one request for up to this many of a browser's links. */
export const DROP_TAKE_MANY_MAX = 20;
/** One drop's answer in a take-many: its items, or the HTTP status a single take would give. */
export type DropTakeManyEntry = Readonly<{ dropId: string } & ({ ok: true; take: DropTakeDto } | { ok: false; status: number })>;

export type DropManageOp = "pause" | "resume" | "close" | "subscribe" | "unsubscribe";

/** A browser's PushSubscription, as `toJSON()` gives it; pushes carry no payload, so no keys. */
export type PushSubscriptionDto = Readonly<{ endpoint: string }>;

/** What a contact-link knock seals for the owner: the chat's invite and an optional first note. */
export type KnockPayload = Readonly<{
  v: 1;
  code: string;
  ttl: string;
  commitment: string;
  psk: string;
  note?: string;
}>;
export const KNOCK_NOTE_MAX = 280;

/**
 * Push services a contact link may register. The Worker fetches the endpoint, so it must be one
 * of these and https: a drop never makes the Worker call an address a visitor chose.
 */
export const PUSH_HOST_SUFFIXES = [
  "fcm.googleapis.com",
  "push.services.mozilla.com",
  "push.apple.com",
  "notify.windows.com",
] as const;

export function isPushEndpoint(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== "string" || endpoint.length > 1024) return false;
  let u: URL;
  try {
    u = new URL(endpoint);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.port !== "" || u.username || u.password) return false;
  return PUSH_HOST_SUFFIXES.some((s) => u.hostname === s || u.hostname.endsWith(`.${s}`));
}

/** The name of a drop's Durable Object: base64url(SHA-256("brnr-drop|" + dropId)). */
export async function dropRef(dropId: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`brnr-drop|${dropId}`)));
  let bin = "";
  for (const b of digest) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** SHA-256 hex of a secret's UTF-8 text, as the server stores it. */
export async function secretHash(secret: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret)));
  return Array.from(d, (b) => b.toString(16).padStart(2, "0")).join("");
}

// ── Links ────────────────────────────────────────────────────────────────────
// Everything after `#` stays in the browser (D5). base64url has no `.`, so fields split cleanly.

/** Canonical base64url of 32 bytes (a public key or a note key). */
const B64U_32 = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;

function b64uText(text: string): string {
  let bin = "";
  for (const b of new TextEncoder().encode(text)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function textB64u(s: string): string | null {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) return null;
  try {
    const b64 = s.replace(/-/g, "+").replace(/_/g, "/");
    const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
    return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  } catch {
    return null;
  }
}

/** Display text, one line, at most DROP_LABEL_MAX characters. */
export function cleanLabel(label: string): string {
  return Array.from(label.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").trim())
    .slice(0, DROP_LABEL_MAX)
    .join("");
}

const fragment = (input: string) => input.slice(input.lastIndexOf("#") + 1).replace(/\s/g, "");

/** `/r#<dropId>.<pk>[.<label>]`: send one secret to whoever holds the key. */
export function requestLink(origin: string, dropId: string, pk: string, label = ""): string {
  const l = cleanLabel(label);
  return `${origin}/r#${dropId}.${pk}${l ? `.${b64uText(l)}` : ""}`;
}

export function parseRequestLink(input: string): { dropId: string; pk: string; label: string } | null {
  const [dropId = "", pk = "", label = "", ...rest] = fragment(input).split(".");
  if (rest.length || !DROP_ID_REGEX.test(dropId) || !B64U_32.test(pk)) return null;
  const text = label ? textB64u(label) : "";
  return text === null ? null : { dropId, pk, label: cleanLabel(text) };
}

/** `/s#<dropId>.<key>`: a note readable once. */
export function noteLink(origin: string, dropId: string, key: string): string {
  return `${origin}/s#${dropId}.${key}`;
}

export function parseNoteLink(input: string): { dropId: string; key: string } | null {
  const [dropId = "", key = "", ...rest] = fragment(input).split(".");
  return rest.length || !DROP_ID_REGEX.test(dropId) || !B64U_32.test(key) ? null : { dropId, key };
}

/** `/a#<dropId>.<pk>`: a contact link. Each visitor starts a new chat with its owner. */
export function aliasLink(origin: string, dropId: string, pk: string): string {
  return `${origin}/a#${dropId}.${pk}`;
}

export function parseAliasLink(input: string): { dropId: string; pk: string } | null {
  const [dropId = "", pk = "", ...rest] = fragment(input).split(".");
  return rest.length || !DROP_ID_REGEX.test(dropId) || !B64U_32.test(pk) ? null : { dropId, pk };
}

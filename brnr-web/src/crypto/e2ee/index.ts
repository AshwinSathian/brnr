/**
 * Web adapter for brnr-e2ee. Maps chatId → conversationId and runs every encrypt and
 * decrypt through the shared flows in @brnr/contracts (withSession underneath).
 *
 * Identity is per chat (D3): each chat gets its own device identity, prekey and session in its
 * own IndexedDB database `brnr-chat:<dbId>`, so contacts can't link one browser across chats.
 * `dbId` is random and kept in the seat: a database name never shows the code (ZSEC-2). A small
 * `brnr-seats-3` database holds each chat's seat (D1): the seat secret, when the chat ends,
 * whether the seat was claimed and whether this browser made the chat. Everything for a chat is
 * deleted when it ends, is left, or is swept after chatEndsAt.
 *
 * Trust: the creator (responder) stores its prekey before the link exists and puts the invite
 * (commitment, psk) only in the link's fragment. The joiner (initiator) keeps the invite in its
 * chat database until it founds the one session, then deletes it (SPEC §16 item 3). The commitment
 * authenticates the creator and psk the joiner; there is nothing to pin. Error codes stay on
 * this device (§16 item 8).
 */
import { LINKS_DB } from "../../lib/links";
import {
  openConversation,
  PREKEY_ID,
  receiveMessage,
  sendText,
  sessionSafetyNumber,
  sessionStatus,
  type ChatId,
  type E2eeDevice,
  type Founding,
} from "@brnr/contracts";
import { createE2ee, isE2eeError, type Bundle, type DeviceIdentity, type E2ee, type Invite, type MessageV3 } from "brnr-e2ee";
import type { Refusal } from "../../lib/refusal";
import { DB_PREFIX, openE2eeDb, req, WebKeyStore } from "./store";

const IDENTITY_KEY = "identity";
/** The joiner's invite and the creator's bundle, until the session is founded. */
const PENDING_KEY = "pending";
/** The person marked the safety numbers as matching (L4). */
const VERIFIED_KEY = "verifiedAt";
const LOCAL_KEY = "local";
/** How long forgetChat waits for other tabs to let go of the chat's database (COR-5). */
const FORGET_TIMEOUT_MS = 2_000;
const SEATS_DB = "brnr-seats-3";
const SEATS_STORE = "seats";
/** Before the first hello answers, a chat is assumed to end a day from now. */
const DAY_MS = 24 * 60 * 60 * 1000;

/** The Web Lock a tab holds while it has the chat open (B1). */
export const seatLockName = (chatId: ChatId) => `brnr-seat:${chatId}`;

export const chatDbName = (seat: Pick<SeatRecord, "dbId">) => `${DB_PREFIX}:${seat.dbId}`;

/** This browser's seat in one chat (D1). */
export type SeatRecord = Readonly<{
  chatId: ChatId;
  /** Random: names the chat's key database, which must not name the code (ZSEC-2). */
  dbId: string;
  /** 32 random bytes, base64url. Sent with every hello; the server keeps its SHA-256. */
  secret: string;
  /** Epoch ms. From the server once a hello succeeded, a local guess before. */
  chatEndsAt: number;
  createdAt: number;
  /** False until a hello claimed it: until then the hello asks to "claim", not "rejoin". */
  claimed: boolean;
  /** Seat 1: this browser made the chat, holds its prekey and publishes its bundle (the responder). */
  creator: boolean;
  /** serverNow − Date.now() at the last hello, so the sweep judges chatEndsAt on server time. */
  skewMs?: number;
  /** forgetChat started but couldn't finish (another tab held the database): the sweep retries. */
  forgotten?: boolean;
  /**
   * A rejoin was refused for good (ZCOR-1): the chat is over for this browser. The secret is
   * gone and the screen is kept to show again; the keys stay until the sweep.
   */
  ended?: Refusal;
}>;

type Ctx = {
  e2ee: E2ee;
  store: WebKeyStore;
  self: DeviceIdentity;
};

const e2ee = createE2ee();
const ctxs = new Map<ChatId, Promise<Ctx>>();
/** The creator's bundle and invite, rebuilt from the stored prekey once per tab. */
const invites = new Map<ChatId, Promise<CreatorInvite | null>>();

// ── Seats database ───────────────────────────────────────────────────────────

let seatsDb: Promise<IDBDatabase> | null = null;
function seats(): Promise<IDBDatabase> {
  seatsDb ??= new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open(SEATS_DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(SEATS_STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? new Error("IndexedDB open failed"));
  }).catch((err: unknown) => {
    seatsDb = null;
    throw err;
  });
  return seatsDb;
}

/** Resolves once the transaction commits, not when its request succeeds (COR-11). */
async function seatTx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await seats();
  const tx = db.transaction(SEATS_STORE, mode);
  const committed = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
  });
  const result = await req(fn(tx.objectStore(SEATS_STORE)));
  await committed;
  return result;
}

/** Read-modify-write of one seat in a single transaction, so two updates can't interleave (COR-11). */
async function updateSeat(chatId: ChatId, fn: (seat: SeatRecord) => SeatRecord | null): Promise<void> {
  const db = await seats();
  const tx = db.transaction(SEATS_STORE, "readwrite");
  const committed = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
  });
  const store = tx.objectStore(SEATS_STORE);
  const seat = (await req(store.get(chatId))) as SeatRecord | undefined;
  const next = seat ? fn(seat) : null;
  if (next && next !== seat) store.put(next, chatId);
  await committed;
}

export async function getSeat(chatId: ChatId): Promise<SeatRecord | null> {
  return ((await seatTx("readonly", (s) => s.get(chatId))) as SeatRecord | undefined) ?? null;
}

export async function listSeats(): Promise<SeatRecord[]> {
  return (await seatTx("readonly", (s) => s.getAll())) as SeatRecord[];
}

async function putSeat(seat: SeatRecord): Promise<void> {
  await seatTx("readwrite", (s) => s.put(seat, seat.chatId));
}

function withLock<T>(name: string, fn: () => Promise<T>): Promise<T> {
  if (typeof navigator !== "undefined" && navigator.locks?.request)
    return navigator.locks.request(name, fn);
  return fn();
}

// ── Per-chat identity ────────────────────────────────────────────────────────

/** A fresh chat identity and seat secret, in memory only (Start, before the code exists). */
export function newSeatMaterial(): { identity: DeviceIdentity; secret: string } {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const secret = btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return { identity: e2ee.generateIdentity(crypto.randomUUID()), secret };
}

/** SHA-256 hex of the secret, as POST /v1/chats takes it. */
export async function seatSecretHash(secret: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret)));
  return Array.from(d, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Stores a chat's identity and seat. The keys are written first: a seat never exists without
 * them. The creator's prekey is made and stored here, before the link exists (SPEC §16 item 4); the
 * joiner's `found` (the creator's bundle and the invite) is kept until it founds the session.
 */
export async function saveSeat(
  chatId: ChatId,
  identity: DeviceIdentity,
  secret: string,
  opts: { chatEndsAt: number; claimed: boolean; creator: boolean; found?: Founding },
): Promise<SeatRecord> {
  const dbId = crypto.randomUUID();
  // ponytail: a crash between this write and the seat's leaves an unnamed key database behind;
  // nothing reads it. Sweep databases no seat names if that ever matters.
  const store = new WebKeyStore(await openE2eeDb(chatDbName({ dbId })));
  try {
    await store.setValue(IDENTITY_KEY, identity);
    if (opts.creator) {
      const { prekey, bundle, invite } = openConversation(e2ee, identity, chatId);
      await store.putPrekey(prekey);
      invites.set(chatId, Promise.resolve({ bundle, invite }));
    }
    if (opts.found) await store.setValue(PENDING_KEY, opts.found);
  } finally {
    store.close();
  }
  const createdAt = Date.now();
  // Never trust a server end time past a day from now (D6).
  const chatEndsAt = Math.min(opts.chatEndsAt, createdAt + DAY_MS + 5 * 60_000);
  const seat: SeatRecord = { chatId, dbId, secret, chatEndsAt, createdAt, claimed: opts.claimed, creator: opts.creator };
  await putSeat(seat);
  return seat;
}

/**
 * This browser's seat for `chatId`, made on first use (the JoinPage tap) with the invite the
 * link carried. Under a cross-tab lock and re-read inside it, so two tabs can't mint two
 * identities for one chat (D1).
 */
export function ensureSeat(chatId: ChatId, found: Founding): Promise<SeatRecord> {
  return withLock(`brnr-seat-create:${chatId}`, async () => {
    const existing = await getSeat(chatId);
    if (existing) return existing;
    const { identity, secret } = newSeatMaterial();
    return saveSeat(chatId, identity, secret, { chatEndsAt: Date.now() + DAY_MS, claimed: false, creator: false, found });
  });
}

/** True iff `bundle` is the one the invite's commitment names for this chat (SPEC §5.3). Never throws. */
export function bundleMatchesInvite(chatId: ChatId, bundle: unknown, commitment: string): boolean {
  return e2ee.verifyBundle({ conversationId: chatId, bundle, commitment });
}

/**
 * A hello succeeded: the seat is ours, the server says when the chat ends, and `skewMs`
 * (serverNow − Date.now()) lets the sweep judge that end on server time (COR-8).
 */
export async function markSeatClaimed(chatId: ChatId, serverEndsAt: number, skewMs = 0): Promise<void> {
  await updateSeat(chatId, (seat) => {
    if (seat.forgotten || seat.ended) return null;
    // The server can't make this browser keep a chat past a day, or sweep it early (D6).
    // Bounds are on server time, like chatEndsAt itself: createdAt is this clock's.
    const created = seat.createdAt + skewMs;
    const chatEndsAt = Math.min(Math.max(serverEndsAt, created), created + DAY_MS + 5 * 60_000);
    // Rewrite only on a real change: a few seconds of skew jitter isn't one.
    const skewMoved = Math.abs((seat.skewMs ?? 0) - skewMs) > 5_000;
    if (seat.claimed && seat.chatEndsAt === chatEndsAt && !skewMoved) return null;
    return { ...seat, claimed: true, chatEndsAt, skewMs };
  });
}

async function load(chatId: ChatId): Promise<Ctx> {
  const seat = await getSeat(chatId);
  if (!seat) throw new Error("NO_CHAT_IDENTITY");
  // Never creates the database (COR-5), and drops itself when another tab deletes it.
  const db = await openE2eeDb(chatDbName(seat), {
    create: false,
    onClose: () => {
      ctxs.delete(chatId);
      invites.delete(chatId);
    },
  });
  const store = new WebKeyStore(db);
  const self = await store.getValue<DeviceIdentity>(IDENTITY_KEY);
  if (!self) {
    store.close();
    throw new Error("NO_CHAT_IDENTITY");
  }
  return { e2ee, store, self };
}

function ctx(chatId: ChatId): Promise<Ctx> {
  let p = ctxs.get(chatId);
  if (!p) {
    p = load(chatId).catch((err: unknown) => {
      ctxs.delete(chatId);
      throw err;
    });
    ctxs.set(chatId, p);
  }
  return p;
}

async function closeCtx(chatId: ChatId): Promise<void> {
  const p = ctxs.get(chatId);
  ctxs.delete(chatId);
  invites.delete(chatId);
  if (p) (await p.catch(() => null))?.store.close();
}

/** Test hook: close every database and forget the module state. */
export async function resetForTests(): Promise<void> {
  for (const id of [...ctxs.keys()]) await closeCtx(id);
  invites.clear();
  launchSwept = false;
  const db = seatsDb;
  seatsDb = null;
  if (db) (await db.catch(() => null))?.close();
}

/** The chat-scoped device id; it is also this browser's participantId in the chat. */
export async function getDeviceId(chatId: ChatId): Promise<string> {
  return (await ctx(chatId)).self.deviceId;
}

/** The device the hello names: the seat binds its boxPk (e2ee-2 plan: wire protocol 3). */
export async function helloDevice(chatId: ChatId): Promise<E2eeDevice> {
  const { self } = await ctx(chatId);
  return { deviceId: self.deviceId, boxPk: self.boxPk };
}

// ── Deleting a chat ──────────────────────────────────────────────────────────

/**
 * Resolves once the database is gone. Other tabs close on versionchange; one that doesn't
 * (an old build) leaves the delete pending, and after FORGET_TIMEOUT_MS this rejects with
 * FORGET_BLOCKED instead of pretending it worked (COR-5). The pending delete still finishes
 * once that tab closes.
 */
function deleteDb(name: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.deleteDatabase(name);
    let timer: ReturnType<typeof setTimeout> | undefined;
    r.onsuccess = () => {
      clearTimeout(timer);
      resolve();
    };
    r.onerror = () => {
      clearTimeout(timer);
      reject(r.error ?? new Error("IndexedDB delete failed"));
    };
    r.onblocked = () => {
      timer ??= setTimeout(() => reject(new Error("FORGET_BLOCKED")), FORGET_TIMEOUT_MS);
    };
  });
}

/**
 * Deletes everything this browser holds for the chat: identity, prekey, session, invite,
 * hidden ids and seat. The seat goes last, and is marked `forgotten` first, so a delete that is
 * blocked or interrupted is finished by the next sweep (COR-5).
 */
export async function forgetChat(chatId: ChatId): Promise<void> {
  await updateSeat(chatId, (seat) => (seat.forgotten ? null : { ...seat, secret: "", forgotten: true }));
  const seat = await getSeat(chatId);
  await closeCtx(chatId);
  if (seat) await deleteDb(chatDbName(seat));
  await seatTx("readwrite", (s) => s.delete(chatId));
}

/**
 * ZCOR-1: a rejoin was refused for good (ended, not found, not seated). The secret goes and the
 * Return list drops the chat; the keys stay until the sweep.
 */
export async function endSeat(chatId: ChatId, refusal: Refusal): Promise<void> {
  await updateSeat(chatId, (seat) => (seat.ended || seat.forgotten ? null : { ...seat, secret: "", ended: refusal }));
}

/** Seats a tab holds open right now (its seat lock): that tab judges the end on fresh skew. */
async function heldSeats(): Promise<Set<string>> {
  if (typeof navigator === "undefined" || !navigator.locks?.query) return new Set();
  const { held = [] } = await navigator.locks.query();
  return new Set(held.map((l) => l.name ?? ""));
}

let launchSwept = false;

/**
 * Deletes every `brnr-*` database that isn't a current name (a chat's, the seats', or this
 * browser's links, lib/links.ts): state from an older protocol is
 * deleted, not migrated (parseState refuses it). Once per launch.
 */
async function sweepOldDatabases(): Promise<void> {
  if (typeof indexedDB.databases !== "function") return;
  for (const { name } of await indexedDB.databases()) {
    if (!name?.startsWith("brnr-") || name.startsWith(`${DB_PREFIX}:`) || name === SEATS_DB || name === LINKS_DB) continue;
    await deleteDb(name).catch((err: unknown) => {
      // Held open by an old tab: the next launch tries again.
      if (!(err instanceof Error && err.message === "FORGET_BLOCKED")) throw err;
    });
  }
}

/**
 * Chats whose end has passed (on server time, from the last hello's skew), and forgets that
 * didn't finish, leave nothing behind (D17, N6, COR-8). The first run of a launch also deletes
 * old databases. Run at startup and on a timer.
 */
export async function sweepEndedChats(now = Date.now()): Promise<void> {
  if (!launchSwept) {
    launchSwept = true;
    await sweepOldDatabases();
  }
  const held = await heldSeats();
  for (const seat of await listSeats()) {
    // Server time decides, but this clock caps it: no chat outlives two local days (D6). A chat
    // open in a tab is left to that tab's own end timer: the stored skew may be stale (ZCOR-7).
    const open = held.has(seatLockName(seat.chatId));
    const ended = (!open && seat.chatEndsAt <= now + (seat.skewMs ?? 0)) || now >= seat.createdAt + 2 * DAY_MS;
    if (!seat.forgotten && !ended) continue;
    try {
      await forgetChat(seat.chatId);
    } catch {
      // still blocked by another tab: the next sweep tries again
    }
  }
}

// ── Local view state ─────────────────────────────────────────────────────────

/**
 * Ids a resync must not show again (COR-10): control messages, reactions and our own hidden
 * sends (by messageId or clientMessageId), plus view-once burns the server hasn't confirmed
 * (COR-9). In the chat's database, so every tab sees them and they go with the chat.
 */
export type LocalView = { hidden: string[]; burns: string[]; deletes?: string[]; nicknames?: Nicknames };
/**
 * Nicknames travel inside E2EE as hidden controls (cf-backend plan, Blind storage), and a control
 * expires on the server like any message, so each side keeps the last ones here: its own, to send
 * again, and the contact's, to show after a reload.
 */
/**
 * `sent` and `sentExpiresAt`: the server id and expiry of our last nickname control, which goes
 * again only once the room no longer holds it.
 */
export type Nicknames = { mine?: string; peer?: string; sent?: string; sentExpiresAt?: string };

export async function loadLocal(chatId: ChatId): Promise<LocalView> {
  return (await (await ctx(chatId)).store.getValue<LocalView>(LOCAL_KEY)) ?? { hidden: [], burns: [] };
}

export async function saveLocal(chatId: ChatId, view: LocalView): Promise<void> {
  // ponytail: the newest 1000 hidden ids (a hidden send keeps two); a chat holds at most 500 live messages.
  await (await ctx(chatId)).store.setValue(LOCAL_KEY, {
    hidden: view.hidden.slice(-1000),
    burns: view.burns,
    deletes: view.deletes ?? [],
    ...(view.nicknames ? { nicknames: view.nicknames } : {}),
  });
}

// ── Keys and the one session ─────────────────────────────────────────────────

export type CreatorInvite = Readonly<{ bundle: Bundle; invite: Invite }>;

/**
 * The creator's bundle (published) and invite (the link's fragment), rebuilt from the stored
 * prekey and kept in memory for this tab. Null once the prekey is gone: it was consumed by the
 * founding, and the link can't be rebuilt.
 */
export function creatorInvite(chatId: ChatId): Promise<CreatorInvite | null> {
  let p = invites.get(chatId);
  if (!p) {
    p = (async () => {
      const c = await ctx(chatId);
      const prekey = await c.store.getPrekey(PREKEY_ID);
      if (!prekey) return null;
      const bundle = c.e2ee.buildBundle({ device: c.self, prekey });
      return { bundle, invite: c.e2ee.createInvite({ conversationId: chatId, bundle, prekey }) };
    })().catch((err: unknown) => {
      invites.delete(chatId);
      throw err;
    });
    invites.set(chatId, p);
  }
  return p;
}

/**
 * Where the chat's one session stands on this device:
 * - `waiting`: none yet. The creator waits for the founding; the joiner holds the invite and can found.
 * - `connecting`: the joiner founded, and hasn't heard back yet (SPEC §6.3 pending).
 * - `ready`: founded and answered, or accepted.
 * - `lost`: it can never be founded or continued here (SPEC §8): the state doesn't parse, the
 *   joiner has neither session nor invite, or the creator has neither session nor prekey.
 */
export type KeyStatus = "waiting" | "connecting" | "ready" | "lost";

export async function keyStatus(chatId: ChatId): Promise<KeyStatus> {
  const c = await ctx(chatId);
  const { session, prekey, value: pending } = await c.store.snapshot<Founding>(chatId, PREKEY_ID, PENDING_KEY);
  if (session) {
    let pendingAnswer: boolean;
    try {
      pendingAnswer = c.e2ee.inspectSession(c.e2ee.parseState(session.serialized)).pending !== null;
    } catch (err) {
      if (isE2eeError(err)) return "lost";
      throw err;
    }
    // A crash between founding and deleting the invite: delete it now (SPEC §16 item 3).
    if (pending) await c.store.deleteValue(PENDING_KEY);
    return pendingAnswer ? "connecting" : "ready";
  }
  return pending || prekey ? "waiting" : "lost";
}

// ── Messages ─────────────────────────────────────────────────────────────────

/**
 * Canonical JSON of the encrypted message, or null when it can't be encrypted: no session and
 * no invite (the creator before the founding), or the invite doesn't match the bundle. The
 * joiner's first call founds the session, then deletes the invite.
 */
export async function encryptOutgoing(chatId: ChatId, text: string): Promise<string | null> {
  const c = await ctx(chatId);
  const pending = (await c.store.getValue<Founding>(PENDING_KEY)) ?? null;
  let m: MessageV3 | null;
  try {
    m = await sendText(c, chatId, text, pending);
  } catch (err) {
    if (isE2eeError(err)) return null;
    throw err;
  }
  if (m === null) return null;
  if (pending) await c.store.deleteValue(PENDING_KEY);
  return c.e2ee.canonicalJson(m);
}

export type DecryptOutcome =
  /**
   * `message` and `messageKey` let the user disclose it in a report (D14); memory only.
   * `accepted`: this message founded the session here (the creator answers with its connect).
   */
  | Readonly<{ kind: "text"; text: string; message: MessageV3; messageKey: Uint8Array; accepted: boolean }>
  /** `text`: the control itself (`{"_brnrControl": …}`), never shown. */
  | Readonly<{ kind: "control"; accepted: boolean; text: string }>
  /** The stored session doesn't parse: the chat can't continue here (SPEC §8). */
  | Readonly<{ kind: "lost" }>
  /** `code` is for local decisions and tests only; never send it to the server (SPEC §16 item 8). */
  | Readonly<{ kind: "failed"; code: string }>;

/**
 * Decrypts one E2EE body from `senderDeviceId` (the server-attested envelope field; the AD
 * binds it). A failure drops the message and has no other effect.
 */
export async function decryptIncoming(chatId: ChatId, senderDeviceId: string, body: string): Promise<DecryptOutcome> {
  const c = await ctx(chatId);
  let message: MessageV3;
  try {
    message = c.e2ee.parseMessage(body);
  } catch (err) {
    if (isE2eeError(err)) return { kind: "failed", code: err.code };
    throw err;
  }
  if ((await sessionStatus(c, chatId)) === "lost") return { kind: "lost" };
  const r = await receiveMessage(c, chatId, senderDeviceId, message);
  if (!r.ok) return { kind: "failed", code: r.code };
  return r.control
    ? { kind: "control", accepted: r.accepted, text: r.text }
    : { kind: "text", text: r.text, message, messageKey: r.messageKey, accepted: r.accepted };
}

/** Builds report disclosures (D14) for messages this tab decrypted. */
export function buildDisclosures(
  items: ReadonlyArray<{ envelopeId: string; message: MessageV3; messageKey: Uint8Array; plaintext: string }>,
) {
  return e2ee.buildReportDisclosure(items.map((i) => ({ ...i, plaintext: new TextEncoder().encode(i.plaintext) }))).items;
}

// ── Safety numbers (SPEC §11) ────────────────────────────────────────────────

/** "They match. Mark verified." (L4). False while there is no session to compare. */
export async function markVerified(chatId: ChatId): Promise<boolean> {
  const c = await ctx(chatId);
  if (!(await sessionSafetyNumber(c, chatId))) return false;
  await c.store.setValue(VERIFIED_KEY, Date.now());
  return true;
}

export async function isVerified(chatId: ChatId): Promise<boolean> {
  return typeof (await (await ctx(chatId)).store.getValue<number>(VERIFIED_KEY)) === "number";
}

const b64u = (u: Uint8Array) => btoa(String.fromCharCode(...u)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (ch) => ch.charCodeAt(0));
const QR_PREFIX = "brnr-sn:";
/** 66 bytes of base64url: what a safety-number QR carries after its prefix. */
const QR_BODY = /^[A-Za-z0-9_-]{88}$/;

/**
 * The QR of our side of the safety number: the library's direction-bound payload (version,
 * local, remote), so scanning your own code never matches.
 */
export async function safetyQr(chatId: ChatId): Promise<string | null> {
  const n = await sessionSafetyNumber(await ctx(chatId), chatId);
  return n ? QR_PREFIX + b64u(n.qrPayload) : null;
}

/** A scanned QR is the contact's code for this chat: their side of the same safety number. */
export async function verifySafetyScan(chatId: ChatId, text: string): Promise<boolean> {
  const body = text.slice(QR_PREFIX.length);
  if (!text.startsWith(QR_PREFIX) || !QR_BODY.test(body)) return false;
  const n = await sessionSafetyNumber(await ctx(chatId), chatId);
  return n !== null && e2ee.verifySafetyNumberPayload(n, fromB64u(body));
}

export async function peerSafetyGroups(chatId: ChatId): Promise<string[] | null> {
  return (await sessionSafetyNumber(await ctx(chatId), chatId))?.groups ?? null;
}

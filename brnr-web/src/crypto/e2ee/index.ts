/**
 * Web adapter for brnr-e2ee. Maps chatId → conversationId and runs every encrypt and
 * decrypt through the shared flows in @brnr/contracts (withSession underneath).
 *
 * Identity is per chat (D3): each chat gets its own device identity, prekeys, sessions and
 * pin, in its own IndexedDB database `brnr-e2ee-v2:<dbId>`, so contacts can't link one
 * browser across chats. `dbId` is random and kept in the seat: a database name never shows the
 * code (ZSEC-2). A small `brnr-seats` database holds each chat's seat (D1): the seat
 * secret, when the chat ends, and whether the seat was claimed. Everything for a chat is
 * deleted when it ends, is left, or is swept after chatEndsAt.
 *
 * Trust: each chat pins one peer identity from a bundle that passed verifyDeviceBundle
 * (TOFU). A key change re-pins as blocked, and the chat ends for this browser (D9). The
 * pinned deviceBoxPk is the only expectedPeerBoxPk ever used (SPEC §19.4). Error codes stay
 * on this device (§19.10).
 */
import {
  BUNDLE_MAX_AGE_MS,
  brnrSafetyNumber,
  currentSpk,
  deleteConversationSession,
  maintainSession,
  nextChatPin,
  receiveMessage,
  refreshPrekeys,
  sendText,
  type ChatId,
  type ChatPin,
  type OneTimePrekeysPublishPayloadV2,
  type ParticipantId,
  type PrekeyBundlePublishPayloadV2,
  type PublishedDeviceBundle,
} from "@brnr/contracts";
import {
  createE2ee,
  isE2eeError,
  type DeviceBundleV2,
  type DeviceIdentityKeyPair,
  type E2ee,
  type MessageV2,
} from "brnr-e2ee";
import type { Refusal } from "../../lib/refusal";
import { DB_NAME, openE2eeDb, req, WebKeyStore } from "./store";

const IDENTITY_KEY = "identity";
const PIN_KEY = "pin";
const LOCAL_KEY = "local";
/** How long forgetChat waits for other tabs to let go of the chat's database (COR-5). */
const FORGET_TIMEOUT_MS = 2_000;
const PREKEY_LOCK = "~prekeys";
const SEATS_DB = "brnr-seats";
const SEATS_STORE = "seats";
/** Before the first hello answers, a chat is assumed to end a day from now. */
const DAY_MS = 24 * 60 * 60 * 1000;

/** The Web Lock a tab holds while it has the chat open (B1). */
export const seatLockName = (chatId: ChatId) => `brnr-seat:${chatId}`;

export const chatDbName = (seat: Pick<SeatRecord, "dbId">) => `${DB_NAME}:${seat.dbId}`;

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
  /** D9: the contact's keys changed. The seat is spent; only the pin waits for the sweep. */
  closed?: boolean;
  /** serverNow − Date.now() at the last hello, so the sweep judges chatEndsAt on server time. */
  skewMs?: number;
  /** forgetChat started but couldn't finish (another tab held the database): the sweep retries. */
  forgotten?: boolean;
  /**
   * A rejoin was refused for good (ZCOR-1): the chat is over for this browser. The secret is
   * gone and the screen is kept to show again; keys and pin stay (TOFU) until the sweep.
   */
  ended?: Refusal;
}>;

type Ctx = {
  e2ee: E2ee;
  store: WebKeyStore;
  self: DeviceIdentityKeyPair;
};

const e2ee = createE2ee();
const ctxs = new Map<ChatId, Promise<Ctx>>();
/** Latest verified peer bundle per chat and when it arrived; its OTP is handed out once. */
const bundles = new Map<ChatId, { bundle: DeviceBundleV2; at: number }>();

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
export function newSeatMaterial(): { identity: DeviceIdentityKeyPair; secret: string } {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const secret = btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return { identity: e2ee.generateDeviceIdentity(crypto.randomUUID()), secret };
}

/** SHA-256 hex of the secret, as POST /v1/chats takes it. */
export async function seatSecretHash(secret: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret)));
  return Array.from(d, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Stores a chat's identity and seat. The identity is written first: a seat never exists without one. */
export async function saveSeat(
  chatId: ChatId,
  identity: DeviceIdentityKeyPair,
  secret: string,
  opts: { chatEndsAt: number; claimed: boolean },
): Promise<SeatRecord> {
  const dbId = crypto.randomUUID();
  // ponytail: a crash between this write and the seat's leaves an unnamed key database behind;
  // nothing reads it. Sweep databases no seat names if that ever matters.
  const store = new WebKeyStore(await openE2eeDb(chatDbName({ dbId })));
  try {
    await store.setValue(IDENTITY_KEY, identity);
  } finally {
    store.close();
  }
  const createdAt = Date.now();
  // Never trust a server end time past a day from now (D6).
  const chatEndsAt = Math.min(opts.chatEndsAt, createdAt + DAY_MS + 5 * 60_000);
  const seat: SeatRecord = { chatId, dbId, secret, chatEndsAt, createdAt, claimed: opts.claimed };
  await putSeat(seat);
  return seat;
}

/**
 * This browser's seat for `chatId`, made on first use (the JoinPage tap). Under a cross-tab
 * lock and re-read inside it, so two tabs can't mint two identities for one chat (D1).
 */
export function ensureSeat(chatId: ChatId): Promise<SeatRecord> {
  return withLock(`brnr-seat-create:${chatId}`, async () => {
    const existing = await getSeat(chatId);
    if (existing) return existing;
    const { identity, secret } = newSeatMaterial();
    return saveSeat(chatId, identity, secret, { chatEndsAt: Date.now() + DAY_MS, claimed: false });
  });
}

/**
 * A hello succeeded: the seat is ours, the server says when the chat ends, and `skewMs`
 * (serverNow − Date.now()) lets the sweep judge that end on server time (COR-8).
 */
export async function markSeatClaimed(chatId: ChatId, serverEndsAt: number, skewMs = 0): Promise<void> {
  await updateSeat(chatId, (seat) => {
    if (seat.closed || seat.forgotten || seat.ended) return null;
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
      bundles.delete(chatId);
    },
  });
  const store = new WebKeyStore(db);
  const self = await store.getValue<DeviceIdentityKeyPair>(IDENTITY_KEY);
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
  bundles.delete(chatId);
  if (p) (await p.catch(() => null))?.store.close();
}

/** Test hook: close every database and forget the module state. */
export async function resetForTests(): Promise<void> {
  for (const id of [...ctxs.keys()]) await closeCtx(id);
  bundles.clear();
  const db = seatsDb;
  seatsDb = null;
  if (db) (await db.catch(() => null))?.close();
}

/** The chat-scoped device id; it is also this browser's participantId in the chat. */
export async function getDeviceId(chatId: ChatId): Promise<string> {
  return (await ctx(chatId)).self.deviceId;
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
 * Deletes everything this browser holds for the chat: identity, keys, sessions, pin, hidden
 * ids and seat. The seat goes last, and is marked `forgotten` first, so a delete that is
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
 * D9: the contact's keys changed. Sessions and the seat secret go, so this browser can't
 * continue or rejoin; the pin stays until the sweep, as the record of what changed.
 */
export async function closeSeat(chatId: ChatId): Promise<void> {
  await updateSeat(chatId, (seat) => ({ ...seat, secret: "", closed: true }));
  try {
    const c = await ctx(chatId);
    for (const { peer, conv } of await c.store.listSessions())
      if (conv === chatId) await deleteConversationSession(c.e2ee, c.store, peer, conv);
  } catch {
    // no identity left: nothing to delete
  }
  bundles.delete(chatId);
}

/**
 * ZCOR-1: a rejoin was refused for good (ended, not found, not seated). The secret goes and the
 * Return list drops the chat; keys and pin stay until the sweep, so a server saying "ended"
 * can't reset trust (TOFU).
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

/**
 * Chats whose end has passed (on server time, from the last hello's skew), and forgets that
 * didn't finish, leave nothing behind (D17, N6, COR-8). Run at startup and on a timer.
 */
export async function sweepEndedChats(now = Date.now()): Promise<void> {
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
export type LocalView = { hidden: string[]; burns: string[]; deletes?: string[] };

export async function loadLocal(chatId: ChatId): Promise<LocalView> {
  return (await (await ctx(chatId)).store.getValue<LocalView>(LOCAL_KEY)) ?? { hidden: [], burns: [] };
}

export async function saveLocal(chatId: ChatId, view: LocalView): Promise<void> {
  // ponytail: the newest 1000 hidden ids (a hidden send keeps two); a chat holds at most 500 live messages.
  await (await ctx(chatId)).store.setValue(LOCAL_KEY, { hidden: view.hidden.slice(-1000), burns: view.burns, deletes: view.deletes ?? [] });
}

// ── Prekeys ──────────────────────────────────────────────────────────────────

/** Rotates the SPK and tops up OTPs if needed (plan §5.5), and returns what to publish. */
export async function prekeyPublishPayloads(
  chatId: ChatId,
  participantId: ParticipantId,
  /** The server's count of our OTPs, when it told us (hello, or a low-pool request): COR-6. */
  serverOtpCount?: number,
): Promise<{
  bundle: PrekeyBundlePublishPayloadV2;
  otps: OneTimePrekeysPublishPayloadV2 | null;
}> {
  const c = await ctx(chatId);
  const { spk, unpublishedOtps } = await c.store.withLock(`${PREKEY_LOCK}:${chatId}`, () =>
    refreshPrekeys(c.e2ee, c.self, c.store, chatId, Date.now(), serverOtpCount),
  );
  return {
    bundle: { v: 2, chatId, participantId, bundle: c.e2ee.buildDeviceBundle({ device: c.self, spk }) },
    otps:
      unpublishedOtps.length === 0
        ? null
        : { v: 2, chatId, participantId, otps: unpublishedOtps.map((o) => ({ otpId: o.otpId, pk: o.pk })) },
  };
}

/** The bundle for the hello: rotates the SPK if due, never touches OTPs. */
export async function helloBundle(chatId: ChatId): Promise<PublishedDeviceBundle> {
  const c = await ctx(chatId);
  const spk = await c.store.withLock(`${PREKEY_LOCK}:${chatId}`, () => currentSpk(c.e2ee, c.self, c.store));
  return c.e2ee.buildDeviceBundle({ device: c.self, spk });
}

// ── Peer bundles and pins ────────────────────────────────────────────────────

export type PeerBundleObservation =
  | Readonly<{ verified: false }>
  | Readonly<{ verified: true; blocked: boolean }>;

/**
 * Verifies a fetched bundle (strict parse and both signatures) and pins its identity on
 * first sight. A later bundle with another device or other keys re-pins as blocked and ends
 * the old sessions. An unverified bundle is never pinned, cached or used.
 */
export async function observePeerBundle(
  chatId: ChatId,
  participantId: ParticipantId,
  raw: unknown,
): Promise<PeerBundleObservation> {
  const c = await ctx(chatId);
  let bundle: DeviceBundleV2;
  try {
    bundle = c.e2ee.parseBundle(raw);
    c.e2ee.verifyDeviceBundle(bundle);
  } catch (err) {
    if (isE2eeError(err)) return { verified: false };
    throw err;
  }
  const blocked = await c.store.withLock(`${PIN_KEY}:${chatId}`, async () => {
    const existing = await readPin(c);
    const { pin, keyChanged } = nextChatPin(existing, participantId, bundle);
    if (keyChanged && existing) await deleteConversationSession(c.e2ee, c.store, existing.deviceId, chatId);
    if (JSON.stringify(pin) !== JSON.stringify(existing)) await c.store.setValue(PIN_KEY, pin);
    return pin.status === "blocked";
  });
  bundles.set(chatId, { bundle, at: Date.now() });
  return { verified: true, blocked };
}

async function readPin(c: Ctx): Promise<ChatPin | null> {
  return (await c.store.getValue<ChatPin>(PIN_KEY)) ?? null;
}

/** The chat's pin, read from IndexedDB every time so every tab sees the same one. */
export async function getPin(chatId: ChatId): Promise<ChatPin | null> {
  return readPin(await ctx(chatId));
}

function takeBundle(chatId: ChatId): () => DeviceBundleV2 | null {
  return () => {
    const cached = bundles.get(chatId);
    // A stale bundle may name a retired SPK; the caller fetches a fresh one instead.
    if (!cached || Date.now() - cached.at > BUNDLE_MAX_AGE_MS) return null;
    const b = cached.bundle;
    // The OTP is single-use: later initiations from this cache get the bundle without it.
    if (b.otp !== undefined) {
      const rest: DeviceBundleV2 = { ...b };
      delete rest.otp;
      bundles.set(chatId, { bundle: rest, at: cached.at });
    }
    return b;
  };
}

// ── Messages ─────────────────────────────────────────────────────────────────

/** Canonical JSON of the encrypted message, or null when there is no usable session yet. */
export async function encryptOutgoing(chatId: ChatId, text: string): Promise<string | null> {
  const c = await ctx(chatId);
  const pin = await readPin(c);
  if (!pin || pin.status !== "ok") return null;
  try {
    const m = await sendText(c, chatId, pin, text, takeBundle(chatId));
    return m === null ? null : c.e2ee.canonicalJson(m);
  } catch (err) {
    if (isE2eeError(err)) return null;
    throw err;
  }
}

export type DecryptOutcome =
  /** `message` and `messageKey` let the user disclose it in a report (D14); memory only. */
  | Readonly<{ kind: "text"; text: string; message: MessageV2; messageKey: Uint8Array }>
  | Readonly<{ kind: "control" }>
  /** Keep the message: no verified pin for its sender yet, or the pin is blocked. */
  | Readonly<{ kind: "pending"; reason: "no-pin" | "blocked" }>
  /** `code` is for local decisions and tests only; never send it to the server (SPEC §19.10). */
  | Readonly<{ kind: "failed"; recovery: boolean; skipTooLarge: boolean; code: string }>;

/**
 * Decrypts one E2EE body from `senderDeviceId` (the server-attested envelope field; the AD
 * binds it). `live` tells whether the peer holds an active seat.
 */
export async function decryptIncoming(
  chatId: ChatId,
  senderDeviceId: string,
  body: string,
  live: boolean,
): Promise<DecryptOutcome> {
  const c = await ctx(chatId);
  let message: MessageV2;
  try {
    message = c.e2ee.parseMessage(body);
  } catch (err) {
    if (isE2eeError(err)) return { kind: "failed", recovery: false, skipTooLarge: false, code: err.code };
    throw err;
  }
  const pin = await readPin(c);
  if (!pin || pin.deviceId !== senderDeviceId) return { kind: "pending", reason: "no-pin" };
  if (pin.status !== "ok") return { kind: "pending", reason: "blocked" };
  const r = await receiveMessage(c, chatId, pin, message, live);
  if (r.ok) return r.control ? { kind: "control" } : { kind: "text", text: r.text, message, messageKey: r.messageKey };
  return { kind: "failed", recovery: r.recovery, skipTooLarge: r.code === "E2EE_SKIP_TOO_LARGE", code: r.code };
}

/** Builds report disclosures (D14) for messages this tab decrypted. */
export function buildDisclosures(
  items: ReadonlyArray<{ envelopeId: string; message: MessageV2; messageKey: Uint8Array; plaintext: string }>,
) {
  return e2ee.buildReportDisclosure(
    items.map((i) => ({ ...i, plaintext: new TextEncoder().encode(i.plaintext) })),
  ).items;
}

/**
 * Recovery and refresh (SPEC §8.4). Returns the control message body to send, and whether a
 * fresh peer bundle is needed first.
 */
export async function maintain(
  chatId: ChatId,
  live: boolean,
  skipTooLargeRepeated: boolean,
): Promise<{ control: string | null; needBundle: boolean }> {
  const c = await ctx(chatId);
  const pin = await readPin(c);
  if (!pin || pin.status !== "ok") return { control: null, needBundle: false };
  try {
    const r = await maintainSession(c, chatId, pin, {
      live,
      servedSpkId: bundles.get(chatId)?.bundle.spkId ?? null,
      skipTooLargeRepeated,
      takeBundle: takeBundle(chatId),
    });
    return { control: r.control ? c.e2ee.canonicalJson(r.control) : null, needBundle: r.needBundle };
  } catch (err) {
    if (isE2eeError(err)) return { control: null, needBundle: false };
    throw err;
  }
}

// ── Safety numbers ───────────────────────────────────────────────────────────

/** "They match. Mark verified." (L4): stamps the ok pin. A key change makes a new pin without it. */
export async function markPinVerified(chatId: ChatId): Promise<boolean> {
  const c = await ctx(chatId);
  return c.store.withLock(`${PIN_KEY}:${chatId}`, async () => {
    const pin = await readPin(c);
    if (!pin || pin.status !== "ok") return false;
    await c.store.setValue(PIN_KEY, { ...pin, verifiedAt: Date.now() });
    return true;
  });
}

export async function pinVerified(chatId: ChatId): Promise<boolean> {
  const pin = await getPin(chatId);
  return pin?.status === "ok" && typeof pin.verifiedAt === "number";
}

const b64u = (u: Uint8Array) => btoa(String.fromCharCode(...u)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (ch) => ch.charCodeAt(0));
const QR_PREFIX = "brnr-sn:";

/**
 * The QR of our side of the safety number: the library's direction-bound payload (version,
 * local, remote), so scanning your own code never matches.
 */
export async function safetyQr(chatId: ChatId): Promise<string | null> {
  const c = await ctx(chatId);
  const pin = await readPin(c);
  return pin ? QR_PREFIX + b64u(brnrSafetyNumber(c.e2ee, c.self, pin).number.qrPayload) : null;
}

/** A scanned QR is the contact's code for this chat: their side of the same safety number. */
export async function verifySafetyScan(chatId: ChatId, text: string): Promise<boolean> {
  if (!text.startsWith(QR_PREFIX)) return false;
  const c = await ctx(chatId);
  const pin = await readPin(c);
  if (!pin || pin.status !== "ok") return false;
  try {
    return c.e2ee.verifySafetyNumberPayload(brnrSafetyNumber(c.e2ee, c.self, pin).number, fromB64u(text.slice(QR_PREFIX.length)));
  } catch {
    return false;
  }
}

export async function peerSafetyGroups(chatId: ChatId): Promise<string[] | null> {
  const c = await ctx(chatId);
  const pin = await readPin(c);
  return pin ? brnrSafetyNumber(c.e2ee, c.self, pin).groups : null;
}

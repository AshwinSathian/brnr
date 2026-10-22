/**
 * Web adapter for @brnr/e2ee. Maps chatId → conversationId and runs every encrypt and
 * decrypt through the shared flows in @brnr/contracts (withSession underneath).
 *
 * Trust: each 1:1 chat pins one peer identity from a bundle that passed
 * verifyDeviceBundle (TOFU). A key change blocks sending and accepting new sessions until
 * the user re-verifies (OQ4). The pinned deviceBoxPk is the only expectedPeerBoxPk ever
 * used (SPEC §19.4). Error codes stay on this device (§19.10).
 *
 * Ephemerality (plan §8.4): sessions live in IndexedDB. They are deleted on panic wipe, chat
 * wipe and block, for peers that left the roster, and at startup for every chat that no
 * open tab holds.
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
} from "@brnr/contracts";
import {
  createE2ee,
  isE2eeError,
  type DeviceBundleV2,
  type DeviceIdentityKeyPair,
  type E2ee,
  type MessageV2,
} from "@brnr/e2ee";
import { openE2eeDb, WebKeyStore } from "./store";

const LEGACY_DB = "brnr-e2ee";
const LEGACY_IDENTITY_KEY = "brnr.web.identity";
const IDENTITY_KEY = "identity";
const pinKey = (chatId: ChatId) => `pin:${chatId}`;
const IDENTITY_LOCK = "~identity";
const CHAT_LOCK_PREFIX = "brnr-chat:";
const PREKEY_LOCK = "~prekeys";

export type IdentityConfidence = "recognized" | "new" | "unavailable";

type Ctx = {
  e2ee: E2ee;
  store: WebKeyStore;
  self: DeviceIdentityKeyPair;
  confidence: IdentityConfidence;
};

let ctxPromise: Promise<Ctx> | null = null;
/** Latest verified peer bundle per chat and when it arrived; its OTP is handed out once. */
const bundles = new Map<ChatId, { bundle: DeviceBundleV2; at: number }>();

/** Reads the deviceId of a v1 identity (kept so the device stays registered), then drops v1 data. */
async function takeLegacyDeviceId(): Promise<string | null> {
  try {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open(LEGACY_DB);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    let id: string | null = null;
    if (db.objectStoreNames.contains("kv")) {
      id = await new Promise<string | null>((resolve) => {
        const g = db.transaction("kv").objectStore("kv").get(LEGACY_IDENTITY_KEY);
        g.onsuccess = () => resolve((g.result as { deviceId?: string } | undefined)?.deviceId ?? null);
        g.onerror = () => resolve(null);
      });
    }
    db.close();
    indexedDB.deleteDatabase(LEGACY_DB);
    return typeof id === "string" && /^[A-Za-z0-9._:-]{1,128}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

async function load(): Promise<Ctx> {
  const e2ee = createE2ee();
  const store = new WebKeyStore(await openE2eeDb());
  // Under a cross-tab lock and re-read inside it, so two first-run tabs cannot both mint one.
  const { self, confidence } = await store.withLock(IDENTITY_LOCK, async () => {
    const stored = await store.getValue<DeviceIdentityKeyPair>(IDENTITY_KEY);
    if (stored) return { self: stored, confidence: "recognized" as IdentityConfidence };
    const deviceId = (await takeLegacyDeviceId()) ?? crypto.randomUUID();
    const fresh = e2ee.generateDeviceIdentity(deviceId);
    await store.clearAll();
    await store.setValue(IDENTITY_KEY, fresh);
    const back = await store.getValue<DeviceIdentityKeyPair>(IDENTITY_KEY);
    return { self: fresh, confidence: (back?.signPk === fresh.signPk ? "new" : "unavailable") as IdentityConfidence };
  });
  return { e2ee, store, self, confidence };
}

function ctx(): Promise<Ctx> {
  if (!ctxPromise)
    ctxPromise = load().catch((err: unknown) => {
      ctxPromise = null;
      throw err;
    });
  return ctxPromise;
}

/** Test hook: close the database and forget the module state. */
export async function resetForTests(): Promise<void> {
  const p = ctxPromise;
  ctxPromise = null;
  bundles.clear();
  if (p) (await p.catch(() => null))?.store.close();
}

export async function getDeviceId(): Promise<string> {
  return (await ctx()).self.deviceId;
}

export async function getIdentityConfidence(): Promise<IdentityConfidence> {
  return (await ctx()).confidence;
}

// ── Prekeys ──────────────────────────────────────────────────────────────────

/**
 * Rotates the SPK and tops up OTPs if needed (plan §5.5), and returns what to publish.
 */
export async function prekeyPublishPayloads(
  chatId: ChatId,
  participantId: ParticipantId,
): Promise<{
  bundle: PrekeyBundlePublishPayloadV2;
  otps: OneTimePrekeysPublishPayloadV2 | null;
}> {
  const c = await ctx();
  const { spk, unpublishedOtps } = await c.store.withLock(PREKEY_LOCK, () =>
    refreshPrekeys(c.e2ee, c.self, c.store, chatId),
  );
  const batch = unpublishedOtps;
  return {
    bundle: { v: 2, chatId, participantId, bundle: c.e2ee.buildDeviceBundle({ device: c.self, spk }) },
    otps:
      batch.length === 0
        ? null
        : { v: 2, chatId, participantId, otps: batch.map((o) => ({ otpId: o.otpId, pk: o.pk })) },
  };
}

/** The bundle for the hello: rotates the SPK if due, never touches OTPs. */
export async function helloBundle(): Promise<PrekeyBundlePublishPayloadV2["bundle"]> {
  const c = await ctx();
  const spk = await c.store.withLock(PREKEY_LOCK, () => currentSpk(c.e2ee, c.self, c.store));
  return c.e2ee.buildDeviceBundle({ device: c.self, spk });
}

// ── Peer bundles and pins ────────────────────────────────────────────────────

export type PeerBundleObservation =
  | Readonly<{ verified: false }>
  | Readonly<{ verified: true; blocked: boolean }>;

/**
 * Verifies a fetched bundle (strict parse and both signatures) and pins its identity on
 * first sight. BRNR chats are 1:1, so a chat has one pin: a later bundle with another device
 * or other keys, for whichever participant, re-pins as blocked and ends the old sessions.
 * An unverified bundle is never pinned, cached or used.
 */
export async function observePeerBundle(
  chatId: ChatId,
  participantId: ParticipantId,
  raw: unknown,
): Promise<PeerBundleObservation> {
  const c = await ctx();
  let bundle: DeviceBundleV2;
  try {
    bundle = c.e2ee.parseBundle(raw);
    c.e2ee.verifyDeviceBundle(bundle);
  } catch (err) {
    if (isE2eeError(err)) return { verified: false };
    throw err;
  }
  const blocked = await c.store.withLock(pinKey(chatId), async () => {
    const existing = await readPin(c, chatId);
    const { pin, keyChanged } = nextChatPin(existing, participantId, bundle);
    if (keyChanged && existing) await deleteConversationSession(c.e2ee, c.store, existing.deviceId, chatId);
    if (JSON.stringify(pin) !== JSON.stringify(existing)) await c.store.setValue(pinKey(chatId), pin);
    return pin.status === "blocked";
  });
  bundles.set(chatId, { bundle, at: Date.now() });
  return { verified: true, blocked };
}

/** The chat's pin, read from IndexedDB every time so every tab sees the same one. */
async function readPin(c: Ctx, chatId: ChatId): Promise<ChatPin | null> {
  return (await c.store.getValue<ChatPin>(pinKey(chatId))) ?? null;
}

export async function isPeerBlocked(chatId: ChatId): Promise<boolean> {
  const c = await ctx();
  return (await readPin(c, chatId))?.status === "blocked";
}

/** True once any peer identity has been pinned for this chat. */
export async function hasPeerPin(chatId: ChatId): Promise<boolean> {
  const c = await ctx();
  return (await readPin(c, chatId)) !== null;
}

/** The user compared the new safety number out of band: unblock the chat. */
export async function acknowledgePeerIdentityChange(chatId: ChatId): Promise<void> {
  const c = await ctx();
  await c.store.withLock(pinKey(chatId), async () => {
    const pin = await readPin(c, chatId);
    if (pin && pin.status === "blocked") await c.store.setValue(pinKey(chatId), { ...pin, status: "ok" });
  });
}

function takeBundle(chatId: ChatId): () => DeviceBundleV2 | null {
  return () => {
    const cached = bundles.get(chatId);
    // A stale bundle may name a retired SPK; the caller fetches a fresh one instead.
    if (!cached || Date.now() - cached.at > BUNDLE_MAX_AGE_MS) return null;
    const b = cached.bundle;
    // The OTP is single-use: later initiations from this cache get the bundle without it.
    // (The key is removed, not set to undefined: strict parsing rejects undefined values.)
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
  const c = await ctx();
  const pin = await readPin(c, chatId);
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
  | Readonly<{ kind: "text"; text: string }>
  | Readonly<{ kind: "control" }>
  /** Keep the message: no verified pin for its sender yet, or the pin is blocked. */
  | Readonly<{ kind: "pending"; reason: "no-pin" | "blocked" }>
  /** `code` is for local decisions and tests only; never send it to the server (SPEC §19.10). */
  | Readonly<{ kind: "failed"; recovery: boolean; skipTooLarge: boolean; code: string }>;

/**
 * Decrypts one E2EE body from `senderDeviceId` (the server-attested envelope field; the AD
 * binds it). The pin is the one this chat holds for that device. `isLive` tells whether a
 * participant is in the chat's roster.
 */
export async function decryptIncoming(
  chatId: ChatId,
  senderDeviceId: string,
  body: string,
  isLive: (participantId: ParticipantId) => boolean,
): Promise<DecryptOutcome> {
  const c = await ctx();
  let message: MessageV2;
  try {
    message = c.e2ee.parseMessage(body);
  } catch (err) {
    if (isE2eeError(err)) return { kind: "failed", recovery: false, skipTooLarge: false, code: err.code };
    throw err;
  }
  const pin = await readPin(c, chatId);
  // Only the chat's pinned device is accepted; another device means a bundle to fetch (and,
  // being a different identity, a block until the user re-verifies).
  if (!pin || pin.deviceId !== senderDeviceId) return { kind: "pending", reason: "no-pin" };
  if (pin.status !== "ok") return { kind: "pending", reason: "blocked" };
  const r = await receiveMessage(c, chatId, pin, message, isLive(pin.participantId));
  if (r.ok) return r.control ? { kind: "control" } : { kind: "text", text: r.text };
  return { kind: "failed", recovery: r.recovery, skipTooLarge: r.code === "E2EE_SKIP_TOO_LARGE", code: r.code };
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
  const c = await ctx();
  const pin = await readPin(c, chatId);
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

// ── Safety numbers (plan §8 step 6a) ─────────────────────────────────────────

export async function peerSafetyGroups(chatId: ChatId): Promise<string[] | null> {
  const c = await ctx();
  const pin = await readPin(c, chatId);
  return pin ? brnrSafetyNumber(c.e2ee, c.self, pin).groups : null;
}

export async function ownSafetyGroups(): Promise<string[]> {
  const c = await ctx();
  return brnrSafetyNumber(c.e2ee, c.self, c.self).groups;
}

// ── Delete paths (SPEC §8.5) ─────────────────────────────────────────────────

/**
 * Deletes every session of the chat. `dropPin` only for user actions (panic wipe, block): a
 * server-sent wipe or freeze keeps the pin, so a server cannot reset TOFU by faking one.
 */
export async function forgetChat(chatId: ChatId, opts: { dropPin: boolean }): Promise<void> {
  const c = await ctx();
  for (const { peer, conv } of await c.store.listSessions())
    if (conv === chatId) await deleteConversationSession(c.e2ee, c.store, peer, conv);
  bundles.delete(chatId);
  if (opts.dropPin) await c.store.withLock(pinKey(chatId), () => c.store.deleteValue(pinKey(chatId)));
}

/** Deletes sessions with pinned peers of this chat who are not in its roster. */
export async function dropPeersNotInRoster(chatId: ChatId, roster: ReadonlyArray<ParticipantId>): Promise<void> {
  const c = await ctx();
  const pin = await readPin(c, chatId);
  if (pin && !roster.includes(pin.participantId))
    await deleteConversationSession(c.e2ee, c.store, pin.deviceId, chatId);
}

/**
 * Holds a shared lock naming this chat while its page is open, so other tabs' startup
 * cleanup leaves its sessions alone. Returns the release function.
 */
export function holdChat(chatId: ChatId): () => void {
  if (typeof navigator === "undefined" || !navigator.locks?.request) return () => undefined;
  let release: (() => void) | null = null;
  const held = new Promise<void>((r) => {
    release = r;
  });
  void navigator.locks.request(`${CHAT_LOCK_PREFIX}${chatId}`, { mode: "shared" }, () => held);
  return () => release?.();
}

/**
 * Startup ephemerality: deletes the sessions of every chat that is neither `currentChatId`
 * nor open in another tab. Skipped where navigator.locks cannot tell which chats are open.
 */
export async function dropSessionsOfClosedChats(currentChatId: ChatId): Promise<void> {
  if (typeof navigator === "undefined" || !navigator.locks?.query) return;
  const c = await ctx();
  const snapshot = await navigator.locks.query();
  const open = new Set<string>([currentChatId]);
  for (const l of [...(snapshot.held ?? []), ...(snapshot.pending ?? [])])
    if (l.name?.startsWith(CHAT_LOCK_PREFIX)) open.add(l.name.slice(CHAT_LOCK_PREFIX.length));
  for (const { peer, conv } of await c.store.listSessions())
    if (!open.has(conv)) await deleteConversationSession(c.e2ee, c.store, peer, conv);
}

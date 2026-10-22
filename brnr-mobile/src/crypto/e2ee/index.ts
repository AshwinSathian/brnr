/**
 * Mobile adapter for @brnr/e2ee. Maps chatId → conversationId and runs every encrypt and
 * decrypt through the shared flows in @brnr/contracts (withSession underneath).
 *
 * - Identity: one DeviceIdentityKeyPair bound to the registered deviceId. If the deviceId
 *   changes (panic wipe re-registers), every key, session and pin is discarded and new keys
 *   are made.
 * - Trust: each 1:1 chat pins one peer identity from a verified bundle (TOFU). Any other
 *   device or keys re-pin as blocked: nothing is sent or accepted until the user re-verifies
 *   (OQ4). The pinned deviceBoxPk is the only expectedPeerBoxPk used (SPEC §19.4).
 * - Randomness: `rng` from prng.ts; the WebCrypto polyfill is installed by index.js first.
 * - Error codes stay on this device (SPEC §19.10).
 */
import {
  BUNDLE_MAX_AGE_MS,
  brnrSafetyNumber,
  currentSpk,
  deleteConversationSession,
  expirePrekeys,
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
import { rng } from "./prng";
import { MobileKeyStore, type FileApi, type SecretApi } from "./store";

const IDENTITY_KEY = "brnr.e2ee.v2.identity";
const pinKey = (chatId: ChatId) => `brnr.e2ee.v2.pin.${chatId}`;
const participantKey = (chatId: ChatId) => `brnr.chat.participant.${chatId}`;
/** chatId → last connect time, for every chat with local E2EE state (pins, participant ids). */
const CHATS_KEY = "brnr.e2ee.v2.chats";
const PREKEY_LOCK = "~prekeys";
/** A chat not connected to for this long has its sessions, pin and participant id deleted. */
export const CHAT_IDLE_DELETE_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_CHATS_BYTES = 2048;

type Base = { e2ee: E2ee; store: MobileKeyStore; secrets: SecretApi };
type Ctx = Base & { self: DeviceIdentityKeyPair };

/** One store per process: two would race over the same files with separate mutexes. */
let basePromise: Promise<Base> | null = null;
let ctxPromise: Promise<Ctx> | null = null;
/** Latest verified peer bundle per chat and when it arrived; its OTP is handed out once. */
const bundles = new Map<ChatId, { bundle: DeviceBundleV2; at: number }>();
const pins = new Map<ChatId, ChatPin | null>();

let platform: (() => { files: FileApi; secrets: SecretApi }) | null = null;

/** Storage backends; production code sets expo-file-system and SecureStore (see platform.ts). */
export function configureE2eeStorage(p: () => { files: FileApi; secrets: SecretApi }): void {
  platform = p;
}

/** Removes the v1 (tweetnacl) keys and sessions. They cannot be used with v2. */
async function dropLegacyV1(secrets: SecretApi): Promise<void> {
  const keys = [
    "brnr.e2ee.identity.signPk",
    "brnr.e2ee.identity.signSk",
    "brnr.e2ee.identity.boxPk",
    "brnr.e2ee.identity.boxSk",
    "brnr.e2ee.identity.signedPrekeyPk",
    "brnr.e2ee.identity.signedPrekeySk",
    "brnr.e2ee.identity.signedPrekeySig",
    "brnr.e2ee.identity.signedPrekeyCreatedAt",
    "brnr.e2ee.prekeys.rotationAt",
  ];
  try {
    const inventory = JSON.parse((await secrets.get("brnr.e2ee.prekeys.inventory")) ?? "{}") as {
      sessionsByChat?: Record<string, string[]>;
    };
    for (const [chat, peers] of Object.entries(inventory.sessionsByChat ?? {})) {
      keys.push(`brnr.e2ee.pins.${chat}`);
      for (const p of peers) keys.push(`brnr.e2ee.session.${chat}.${p}`);
    }
    const otpIndex = JSON.parse((await secrets.get("brnr.e2ee.otp.index")) ?? "{}") as { otpKeyIds?: string[] };
    for (const id of otpIndex.otpKeyIds ?? []) keys.push(`brnr.e2ee.otp.entry.${id}`);
    keys.push("brnr.e2ee.prekeys.inventory", "brnr.e2ee.otp.index");
    for (const k of keys) await secrets.remove(k).catch(() => undefined);
  } catch {
    // Best effort: unreadable v1 data is simply left unused.
  }
}

function base(): Promise<Base> {
  if (!basePromise) {
    if (!platform) throw new Error("E2EE storage not configured");
    const { files, secrets } = platform();
    basePromise = MobileKeyStore.open(files, secrets, rng).then(
      (store) => ({ e2ee: createE2ee({ rng }), store, secrets }),
      (err: unknown) => {
        basePromise = null;
        throw err;
      },
    );
  }
  return basePromise;
}

async function readChats(secrets: SecretApi): Promise<Record<string, number>> {
  return JSON.parse((await secrets.get(CHATS_KEY)) ?? "{}") as Record<string, number>;
}

async function writeChats(secrets: SecretApi, chats: Record<string, number>): Promise<void> {
  // Keep the newest chats when the index would outgrow a SecureStore item. A dropped chat's
  // pin and participant id are deleted with it, so nothing outlives its index entry.
  let entries = Object.entries(chats).sort((a, b) => b[1] - a[1]);
  while (entries.length > 0 && JSON.stringify(Object.fromEntries(entries)).length > MAX_CHATS_BYTES) {
    const [dropped] = entries[entries.length - 1]!;
    await secrets.remove(pinKey(dropped));
    await secrets.remove(participantKey(dropped));
    pins.delete(dropped);
    entries = entries.slice(0, -1);
  }
  await secrets.set(CHATS_KEY, JSON.stringify(Object.fromEntries(entries)));
}

/** Deletes every key, session, pin and participant id this device holds. */
async function wipeLocal(b: Base): Promise<void> {
  await b.store.clearAll();
  await dropLegacyV1(b.secrets);
  for (const chat of Object.keys(await readChats(b.secrets))) {
    await b.secrets.remove(pinKey(chat));
    await b.secrets.remove(participantKey(chat));
  }
  await b.secrets.remove(CHATS_KEY);
  await b.secrets.remove(IDENTITY_KEY);
  pins.clear();
  bundles.clear();
}

async function load(deviceId: string): Promise<Ctx> {
  const b = await base();
  // A fresh container (reinstall, backup restore) has lost the replay sets and OTP index the
  // keychain items depend on: start over rather than keep keys without their guards.
  if (b.store.fresh) {
    await wipeLocal(b);
    await b.store.markContainerReady();
  }
  const raw = await b.secrets.get(IDENTITY_KEY);
  let self = raw ? (JSON.parse(raw) as DeviceIdentityKeyPair) : null;
  if (self === null || self.deviceId !== deviceId) {
    // New device registration: nothing from the old identity may be reused.
    await wipeLocal(b);
    self = b.e2ee.generateDeviceIdentity(deviceId);
    await b.secrets.set(IDENTITY_KEY, JSON.stringify(self));
  }
  const c: Ctx = { ...b, self };
  await b.store.sweepTombstones();
  await b.store.withLock(PREKEY_LOCK, () => expirePrekeys(b.store));
  // Chats not connected to for a week: sessions, pin and participant id go.
  const chats = await readChats(b.secrets);
  const now = Date.now();
  for (const [chat, seen] of Object.entries(chats)) {
    if (now - seen < CHAT_IDLE_DELETE_MS) continue;
    await forgetChatIn(c, chat, { dropPin: true });
    await b.secrets.remove(participantKey(chat));
    delete chats[chat];
  }
  await writeChats(b.secrets, chats);
  return c;
}

/** Contexts switch one at a time, so a new identity never races work on the old one. */
function ctx(deviceId: string): Promise<Ctx> {
  const prev = ctxPromise;
  if (prev) {
    const next = prev.then(
      (c) => (c.self.deviceId === deviceId ? c : load(deviceId)),
      () => load(deviceId),
    );
    ctxPromise = next;
    return next;
  }
  ctxPromise = load(deviceId).catch((err: unknown) => {
    ctxPromise = null;
    throw err;
  });
  return ctxPromise;
}

/** Panic wipe: removes every E2EE key, session, pin and participant id on this device. */
export async function wipeAllE2ee(): Promise<void> {
  const prev = ctxPromise;
  ctxPromise = null;
  await prev?.catch(() => undefined);
  await wipeLocal(await base());
}

/** Records that the user connected to this chat now (stale-chat cleanup, M4). */
export async function touchChat(deviceId: string, chatId: ChatId): Promise<void> {
  const c = await ctx(deviceId);
  const chats = await readChats(c.secrets);
  chats[chatId] = Date.now();
  await writeChats(c.secrets, chats);
}

/** The per-chat participant id, kept so the device can rejoin the same chat. */
export async function getOrCreateChatParticipantId(deviceId: string, chatId: ChatId): Promise<ParticipantId> {
  const c = await ctx(deviceId);
  const existing = await c.secrets.get(participantKey(chatId));
  if (existing) return existing;
  const id = Array.from(rng(16), (x) => x.toString(16).padStart(2, "0")).join("");
  await touchChat(deviceId, chatId);
  await c.secrets.set(participantKey(chatId), id);
  return id;
}

/** Test hook. */
export function resetForTests(): void {
  basePromise = null;
  ctxPromise = null;
  bundles.clear();
  pins.clear();
}

async function getPin(c: Ctx, chatId: ChatId): Promise<ChatPin | null> {
  if (!pins.has(chatId)) {
    const raw = await c.secrets.get(pinKey(chatId));
    // A setPin that finished during the read wins over this (possibly stale) value.
    if (!pins.has(chatId)) pins.set(chatId, raw ? (JSON.parse(raw) as ChatPin) : null);
  }
  return pins.get(chatId) ?? null;
}

async function setPin(c: Ctx, chatId: ChatId, pin: ChatPin | null): Promise<void> {
  pins.set(chatId, pin);
  if (pin) {
    const chats = await readChats(c.secrets);
    if (chats[chatId] === undefined) {
      chats[chatId] = Date.now();
      await writeChats(c.secrets, chats);
    }
    await c.secrets.set(pinKey(chatId), JSON.stringify(pin));
  } else {
    await c.secrets.remove(pinKey(chatId));
  }
}

// ── Prekeys ──────────────────────────────────────────────────────────────────

export async function prekeyPublishPayloads(
  deviceId: string,
  chatId: ChatId,
  participantId: ParticipantId,
): Promise<{
  bundle: PrekeyBundlePublishPayloadV2;
  otps: OneTimePrekeysPublishPayloadV2 | null;
}> {
  const c = await ctx(deviceId);
  const { spk, unpublishedOtps } = await c.store.withLock(PREKEY_LOCK, () =>
    refreshPrekeys(c.e2ee, c.self, c.store, chatId),
  );
  const batch = unpublishedOtps; // already marked uploaded inside the lock
  return {
    bundle: { v: 2, chatId, participantId, bundle: c.e2ee.buildDeviceBundle({ device: c.self, spk }) },
    otps: batch.length === 0 ? null : { v: 2, chatId, participantId, otps: batch.map((o) => ({ otpId: o.otpId, pk: o.pk })) },
  };
}

/** The bundle for the hello: rotates the SPK if due, never touches OTPs. */
export async function helloBundle(deviceId: string): Promise<PrekeyBundlePublishPayloadV2["bundle"]> {
  const c = await ctx(deviceId);
  const spk = await c.store.withLock(PREKEY_LOCK, () => currentSpk(c.e2ee, c.self, c.store));
  return c.e2ee.buildDeviceBundle({ device: c.self, spk });
}

// ── Peer bundles and pins ────────────────────────────────────────────────────

export type PeerBundleObservation = Readonly<{ verified: false }> | Readonly<{ verified: true; blocked: boolean }>;

export async function observePeerBundle(
  deviceId: string,
  chatId: ChatId,
  participantId: ParticipantId,
  raw: unknown,
): Promise<PeerBundleObservation> {
  const c = await ctx(deviceId);
  let bundle: DeviceBundleV2;
  try {
    bundle = c.e2ee.parseBundle(raw);
    c.e2ee.verifyDeviceBundle(bundle);
  } catch (err) {
    if (isE2eeError(err)) return { verified: false };
    throw err;
  }
  // Serialised per chat, so two quick responses cannot both pin as "ok".
  const blocked = await c.store.withLock(`~pin:${chatId}`, async () => {
    const existing = await getPin(c, chatId);
    const { pin, keyChanged } = nextChatPin(existing, participantId, bundle);
    if (keyChanged && existing) await deleteConversationSession(c.e2ee, c.store, existing.deviceId, chatId);
    if (JSON.stringify(pin) !== JSON.stringify(existing)) await setPin(c, chatId, pin);
    return pin.status === "blocked";
  });
  bundles.set(chatId, { bundle, at: Date.now() });
  return { verified: true, blocked };
}

export async function peerPin(deviceId: string, chatId: ChatId): Promise<ChatPin | null> {
  return getPin(await ctx(deviceId), chatId);
}

export async function acknowledgePeerIdentityChange(deviceId: string, chatId: ChatId): Promise<void> {
  const c = await ctx(deviceId);
  await c.store.withLock(`~pin:${chatId}`, async () => {
    const pin = await getPin(c, chatId);
    if (pin && pin.status === "blocked") await setPin(c, chatId, { ...pin, status: "ok" });
  });
}

function takeBundle(chatId: ChatId): () => DeviceBundleV2 | null {
  return () => {
    const cached = bundles.get(chatId);
    // A stale bundle may name a retired SPK; the caller fetches a fresh one instead.
    if (!cached || Date.now() - cached.at > BUNDLE_MAX_AGE_MS) return null;
    const b = cached.bundle;
    // Single-use OTP; the key is removed, never set to undefined (strict parsing).
    if (b.otp !== undefined) {
      const rest: DeviceBundleV2 = { ...b };
      delete rest.otp;
      bundles.set(chatId, { bundle: rest, at: cached.at });
    }
    return b;
  };
}

// ── Messages ─────────────────────────────────────────────────────────────────

export async function encryptOutgoing(deviceId: string, chatId: ChatId, text: string): Promise<string | null> {
  const c = await ctx(deviceId);
  const pin = await getPin(c, chatId);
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
  | Readonly<{ kind: "pending"; reason: "no-pin" | "blocked" }>
  /** `code` is for local decisions and tests only; never send it to the server. */
  | Readonly<{ kind: "failed"; recovery: boolean; skipTooLarge: boolean; code: string }>;

export async function decryptIncoming(
  deviceId: string,
  chatId: ChatId,
  senderDeviceId: string,
  body: string,
  isLive: (participantId: ParticipantId) => boolean,
): Promise<DecryptOutcome> {
  const c = await ctx(deviceId);
  let message: MessageV2;
  try {
    message = c.e2ee.parseMessage(body);
  } catch (err) {
    if (isE2eeError(err)) return { kind: "failed", recovery: false, skipTooLarge: false, code: err.code };
    throw err;
  }
  const pin = await getPin(c, chatId);
  if (!pin || pin.deviceId !== senderDeviceId) return { kind: "pending", reason: "no-pin" };
  if (pin.status !== "ok") return { kind: "pending", reason: "blocked" };
  const r = await receiveMessage(c, chatId, pin, message, isLive(pin.participantId));
  if (r.ok) return r.control ? { kind: "control" } : { kind: "text", text: r.text };
  return { kind: "failed", recovery: r.recovery, skipTooLarge: r.code === "E2EE_SKIP_TOO_LARGE", code: r.code };
}

export async function maintain(
  deviceId: string,
  chatId: ChatId,
  live: boolean,
  skipTooLargeRepeated: boolean,
): Promise<{ control: string | null; needBundle: boolean }> {
  const c = await ctx(deviceId);
  const pin = await getPin(c, chatId);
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

/** 12 groups of 5 digits, for the pinned peer (plan §8 step 6a). */
export async function safetyNumber(deviceId: string, chatId: ChatId): Promise<string[] | null> {
  const c = await ctx(deviceId);
  const pin = await getPin(c, chatId);
  return pin ? brnrSafetyNumber(c.e2ee, c.self, pin).groups : null;
}

// ── Delete paths (SPEC §8.5) ─────────────────────────────────────────────────

async function forgetChatIn(c: Ctx, chatId: ChatId, opts: { dropPin: boolean }): Promise<void> {
  for (const { peer, conv } of await c.store.listSessions())
    if (conv === chatId) await deleteConversationSession(c.e2ee, c.store, peer, conv);
  bundles.delete(chatId);
  if (opts.dropPin) await setPin(c, chatId, null);
}

/**
 * Deletes every session of the chat. `dropPin` only for user actions (block): a server-sent
 * wipe or freeze keeps the pin, so a server cannot reset TOFU by faking one.
 */
export async function forgetChat(deviceId: string, chatId: ChatId, opts: { dropPin: boolean }): Promise<void> {
  await forgetChatIn(await ctx(deviceId), chatId, opts);
}

/** Deletes the session with the pinned peer when the peer is no longer in the roster. */
export async function dropPeerIfNotInRoster(
  deviceId: string,
  chatId: ChatId,
  roster: ReadonlyArray<ParticipantId>,
): Promise<void> {
  const c = await ctx(deviceId);
  const pin = await getPin(c, chatId);
  if (pin && !roster.includes(pin.participantId)) await deleteConversationSession(c.e2ee, c.store, pin.deviceId, chatId);
}

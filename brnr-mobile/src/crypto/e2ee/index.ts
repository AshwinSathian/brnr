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
import { rng } from "./prng";
import { MobileKeyStore, type FileApi, type SecretApi } from "./store";

const IDENTITY_KEY = "brnr.e2ee.v2.identity";
const pinKey = (chatId: ChatId) => `brnr.e2ee.v2.pin.${chatId}`;
/** Chats that have a pin, so an identity reset can remove them all. */
const PIN_INDEX_KEY = "brnr.e2ee.v2.pins";
const PREKEY_LOCK = "~prekeys";

type Ctx = { e2ee: E2ee; store: MobileKeyStore; self: DeviceIdentityKeyPair; secrets: SecretApi };

let ctxPromise: Promise<Ctx> | null = null;
let ctxDeviceId: string | null = null;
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
    keys.push("brnr.e2ee.prekeys.inventory", "brnr.e2ee.otp.index");
    for (const k of keys) await secrets.remove(k).catch(() => undefined);
  } catch {
    // Best effort: unreadable v1 data is simply left unused.
  }
}

async function load(deviceId: string): Promise<Ctx> {
  if (!platform) throw new Error("E2EE storage not configured");
  const { files, secrets } = platform();
  const e2ee = createE2ee({ rng });
  const store = await MobileKeyStore.open(files, secrets, rng);
  const raw = await secrets.get(IDENTITY_KEY);
  let self = raw ? (JSON.parse(raw) as DeviceIdentityKeyPair) : null;
  if (self === null || self.deviceId !== deviceId) {
    // New device registration: nothing from the old identity may be reused.
    await store.clearAll();
    await dropLegacyV1(secrets);
    for (const chat of JSON.parse((await secrets.get(PIN_INDEX_KEY)) ?? "[]") as string[])
      await secrets.remove(pinKey(chat));
    await secrets.remove(PIN_INDEX_KEY);
    self = e2ee.generateDeviceIdentity(deviceId);
    await secrets.set(IDENTITY_KEY, JSON.stringify(self));
    pins.clear();
    bundles.clear();
  }
  await store.sweepTombstones();
  return { e2ee, store, self, secrets };
}

function ctx(deviceId: string): Promise<Ctx> {
  if (!ctxPromise || ctxDeviceId !== deviceId) {
    ctxDeviceId = deviceId;
    ctxPromise = load(deviceId).catch((err: unknown) => {
      ctxPromise = null;
      throw err;
    });
  }
  return ctxPromise;
}

/** Test hook. */
export function resetForTests(): void {
  ctxPromise = null;
  ctxDeviceId = null;
  bundles.clear();
  pins.clear();
}

async function getPin(c: Ctx, chatId: ChatId): Promise<ChatPin | null> {
  if (!pins.has(chatId)) {
    const raw = await c.secrets.get(pinKey(chatId));
    pins.set(chatId, raw ? (JSON.parse(raw) as ChatPin) : null);
  }
  return pins.get(chatId) ?? null;
}

async function setPin(c: Ctx, chatId: ChatId, pin: ChatPin | null): Promise<void> {
  pins.set(chatId, pin);
  const index = new Set(JSON.parse((await c.secrets.get(PIN_INDEX_KEY)) ?? "[]") as string[]);
  if (pin) {
    index.add(chatId);
    await c.secrets.set(PIN_INDEX_KEY, JSON.stringify([...index]));
    await c.secrets.set(pinKey(chatId), JSON.stringify(pin));
  } else {
    await c.secrets.remove(pinKey(chatId));
    index.delete(chatId);
    await c.secrets.set(PIN_INDEX_KEY, JSON.stringify([...index]));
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
  const { spk, unpublishedOtps } = await c.store.withLock(PREKEY_LOCK, () => refreshPrekeys(c.e2ee, c.self, c.store));
  const batch = unpublishedOtps; // already marked uploaded inside the lock
  return {
    bundle: { v: 2, chatId, participantId, bundle: c.e2ee.buildDeviceBundle({ device: c.self, spk }) },
    otps: batch.length === 0 ? null : { v: 2, chatId, participantId, otps: batch.map((o) => ({ otpId: o.otpId, pk: o.pk })) },
  };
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
  const existing = await getPin(c, chatId);
  const { pin, keyChanged } = nextChatPin(existing, participantId, bundle);
  if (keyChanged && existing) await deleteConversationSession(c.e2ee, c.store, existing.deviceId, chatId);
  if (JSON.stringify(pin) !== JSON.stringify(existing)) await setPin(c, chatId, pin);
  bundles.set(chatId, { bundle, at: Date.now() });
  return { verified: true, blocked: pin.status === "blocked" };
}

export async function peerPin(deviceId: string, chatId: ChatId): Promise<ChatPin | null> {
  return getPin(await ctx(deviceId), chatId);
}

export async function acknowledgePeerIdentityChange(deviceId: string, chatId: ChatId): Promise<void> {
  const c = await ctx(deviceId);
  const pin = await getPin(c, chatId);
  if (pin && pin.status === "blocked") await setPin(c, chatId, { ...pin, status: "ok" });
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

/** Panic wipe and chat wipe: delete every session of the chat, then its pin. */
export async function forgetChat(deviceId: string, chatId: ChatId): Promise<void> {
  const c = await ctx(deviceId);
  for (const { peer, conv } of await c.store.listSessions())
    if (conv === chatId) await deleteConversationSession(c.e2ee, c.store, peer, conv);
  bundles.delete(chatId);
  await setPin(c, chatId, null);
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

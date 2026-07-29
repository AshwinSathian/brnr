/**
 * Web E2EE session management.
 *
 * Device identity (signing/boxing keypairs, deviceId) and TOFU peer-identity
 * pins are persisted in IndexedDB so they survive a full browser restart —
 * not just the tab lifetime. Double-ratchet session state remains in
 * sessionStorage, matching the ephemeral nature of BRNR chats.
 */
import type {
  ChatId,
  DeviceKeyBundleV1,
  E2eeDoubleRatchetMessage,
  MessageEnvelope,
  OneTimePrekeysPublishPayload,
  ParticipantId,
  PrekeyBundlePublishPayload,
  UUID,
} from "@brnr/contracts";
import {
  ChatEvents,
  DEVICE_BUNDLE_SIG_PAYLOAD_TAG,
  MessageBodyType,
} from "@brnr/contracts";
import nacl from "tweetnacl";
import * as naclUtil from "tweetnacl-util";
import {
  E2EE_STORAGE_KEYS,
  buildAssociatedData,
  decryptRatchetMessage,
  deserializeState,
  encryptRatchetMessage,
  initializeAsInitiator,
  initializeAsResponderFromHandshake,
  plaintextByteLenBucket,
  serializeState,
  signDeviceBundlePayload,
  verifyDeviceBundle as sharedVerifyDeviceBundle,
  type DHPair,
  type DoubleRatchetState,
} from "@brnr/crypto";

// ── Browser PRNG ─────────────────────────────────────────────────────────────
nacl.setPRNG((x, n) => {
  const bytes = new Uint8Array(n);
  crypto.getRandomValues(bytes);
  x.set(bytes);
});

// ── Helpers ───────────────────────────────────────────────────────────────────
function b64(bytes: Uint8Array): string {
  return naclUtil.encodeBase64(bytes);
}

// ── IndexedDB key-value store ────────────────────────────────────────────────
// A single object store keyed by string. Used for device identity and TOFU
// pin state — anything that must survive a full browser restart.
const IDB_NAME = "brnr-e2ee";
const IDB_STORE = "kv";
const IDB_VERSION = 1;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error("IndexedDB open failed"));
    }).catch((err) => {
      // A failed open must not poison every future call for the rest of the
      // tab session — reset the cache so the next caller retries a fresh
      // indexedDB.open() instead of re-awaiting this same rejected promise.
      dbPromise = null;
      throw err;
    });
  }
  return dbPromise;
}

async function idbGet<T>(key: string): Promise<T | null> {
  try {
    const db = await openDb();
    return await new Promise<T | null>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
      req.onerror = () => reject(req.error ?? new Error("IndexedDB get failed"));
    });
  } catch {
    // Unsupported / private browsing — caller falls back to "not found".
    return null;
  }
}

async function idbSet(key: string, value: unknown): Promise<boolean> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("IndexedDB set failed"));
    });
    return true;
  } catch {
    // Best-effort persistence only — caller decides how to react to failure.
    return false;
  }
}

async function idbDelete(key: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("IndexedDB delete failed"));
    });
  } catch {
    // Best-effort persistence only.
  }
}

// ── sessionStorage (double-ratchet session state only) ───────────────────────
const SS = {
  get: (key: string): string | null => {
    try { return sessionStorage.getItem(key); } catch { return null; }
  },
  set: (key: string, value: string): void => {
    try { sessionStorage.setItem(key, value); } catch { /* private browsing */ }
  },
};

// ── Device bundle signing / verification ─────────────────────────────────────
// Delegates to @brnr/crypto — the same implementation mobile and the server
// (brnr-api) use, so a bundle signs/verifies identically everywhere.
export { buildDeviceBundleSigningPayload } from "@brnr/crypto";

/**
 * Verifies a fetched peer device bundle's signature before any of its key
 * material is trusted. Returns false for bundles with a tampered field
 * (signature no longer matches), an unrecognized schema version, or a
 * payload signed under an unrecognized tag. Delegates to @brnr/crypto — the
 * same implementation mobile and the server (brnr-api) use, so a bundle
 * verifies (or doesn't) identically everywhere it's checked.
 */
export function verifyDeviceBundle(bundle: DeviceKeyBundleV1): boolean {
  return sharedVerifyDeviceBundle(bundle).ok;
}

export function isValidBundle(bundle: DeviceKeyBundleV1): boolean {
  return verifyDeviceBundle(bundle);
}

// ── Device identity (IndexedDB-backed, survives browser restart) ────────────
const IDENTITY_KEY = "brnr.web.identity";

type StoredIdentity = Readonly<{
  deviceId: UUID;
  signPkB64: string;
  signSkB64: string;
  boxPkB64: string;
  boxSkB64: string;
  spkPkB64: string;
  spkSkB64: string;
  spkSigB64: string;
  createdAt: string;
}>;

export type WebIdentity = {
  deviceId: UUID;
  bundle: DeviceKeyBundleV1;
  boxSkB64: string;
  spkSkB64: string;
};

function bundleFromStored(s: StoredIdentity): DeviceKeyBundleV1 {
  return {
    v: 1,
    deviceId: s.deviceId,
    identitySignPkB64: s.signPkB64,
    identityBoxPkB64: s.boxPkB64,
    signedPrekeyBoxPkB64: s.spkPkB64,
    signedPrekeySigB64: s.spkSigB64,
    createdAt: s.createdAt,
    bundleSigPayloadV: DEVICE_BUNDLE_SIG_PAYLOAD_TAG,
  };
}

function identityFromStored(s: StoredIdentity): WebIdentity {
  return {
    deviceId: s.deviceId,
    bundle: bundleFromStored(s),
    boxSkB64: s.boxSkB64,
    spkSkB64: s.spkSkB64,
  };
}

let identityCache: WebIdentity | null = null;

/**
 * Whether this session's device identity was found already persisted
 * (`"recognized"`), had to be freshly minted because none was found or a
 * persisted write couldn't be confirmed (`"new"`), or IndexedDB is entirely
 * unusable in this browser context (`"unavailable"`). Surfaced in the UI so
 * a silent re-mint (e.g. from a transient IndexedDB failure) is visible
 * instead of presenting as an unexplained "old messages look like someone
 * else's" bug.
 */
export type IdentityConfidence = "recognized" | "new" | "unavailable";
let identityConfidence: IdentityConfidence | null = null;

export function getIdentityConfidence(): IdentityConfidence | null {
  return identityConfidence;
}

export async function getOrCreateIdentity(): Promise<WebIdentity> {
  if (identityCache) return identityCache;

  const existing = await idbGet<StoredIdentity>(IDENTITY_KEY);
  if (existing) {
    identityConfidence = "recognized";
    identityCache = identityFromStored(existing);
    return identityCache;
  }

  const deviceId = crypto.randomUUID();
  const signKp = nacl.sign.keyPair();
  const boxKp = nacl.box.keyPair();
  const spkKp = nacl.box.keyPair();
  const createdAt = new Date().toISOString();

  const spkSig = signDeviceBundlePayload(
    {
      v: 1,
      deviceId,
      createdAt,
      identitySignPkB64: b64(signKp.publicKey),
      identityBoxPkB64: b64(boxKp.publicKey),
      signedPrekeyBoxPkB64: b64(spkKp.publicKey),
    },
    b64(signKp.secretKey),
  );

  const stored: StoredIdentity = {
    deviceId,
    signPkB64: b64(signKp.publicKey),
    signSkB64: b64(signKp.secretKey),
    boxPkB64: b64(boxKp.publicKey),
    boxSkB64: b64(boxKp.secretKey),
    spkPkB64: b64(spkKp.publicKey),
    spkSkB64: b64(spkKp.secretKey),
    spkSigB64: spkSig,
    createdAt,
  };

  const wrote = await idbSet(IDENTITY_KEY, stored);
  // Verify-by-readback: confirm the write actually landed before trusting it
  // as persisted. A write that silently no-ops (private browsing, quota,
  // storage eviction) must not be reported as "recognized" on the next load —
  // it must be reported as "unavailable" now, since this device's identity
  // cannot survive a restart either way.
  const readBack = wrote ? await idbGet<StoredIdentity>(IDENTITY_KEY) : null;
  identityConfidence =
    readBack?.deviceId === deviceId ? "new" : "unavailable";

  identityCache = identityFromStored(stored);
  return identityCache;
}

// ── TOFU peer identity pinning (IndexedDB-backed, keyed per chat+participant) ─
// On first observation of a peer's identity keys for a given chat+participant
// we pin them. If a later observation carries different keys, sending is
// blocked until the user explicitly re-verifies (OQ4) — this is not a
// dismissible warning, it is enforced inside tryEncryptOutgoing itself.
const PINS_KEY = "brnr.web.pins";

type PinStatus = "ok" | "blocked";

type PinEntry = Readonly<{
  identitySignPkB64: string;
  identityBoxPkB64: string;
  status: PinStatus;
}>;

type PinsStore = Record<string, PinEntry>;

function pinKey(chatId: ChatId, participantId: ParticipantId): string {
  return `${chatId}::${participantId}`;
}

let pinsCache: PinsStore | null = null;

async function loadPins(): Promise<PinsStore> {
  if (pinsCache) return pinsCache;
  pinsCache = (await idbGet<PinsStore>(PINS_KEY)) ?? {};
  return pinsCache;
}

async function savePins(pins: PinsStore): Promise<void> {
  pinsCache = pins;
  await idbSet(PINS_KEY, pins);
}

export type PeerBundleObservation = Readonly<
  | { verified: true; blocked: boolean }
  | { verified: false }
>;

/**
 * Records a peer's device bundle for TOFU pinning. Must be called whenever a
 * peer's bundle is fetched, before it is used for encryption. Returns
 * `{ verified: false }` if the bundle's signature doesn't check out (in
 * which case it must never be pinned or used). Returns `blocked: true` when
 * the peer's identity keys differ from what was previously pinned for this
 * chat+participant — sending stays blocked until `acknowledgePeerIdentityChange`
 * is called.
 */
export async function observePeerBundle(
  chatId: ChatId,
  participantId: ParticipantId,
  bundle: DeviceKeyBundleV1,
): Promise<PeerBundleObservation> {
  if (!verifyDeviceBundle(bundle)) return { verified: false };

  const pins = await loadPins();
  const key = pinKey(chatId, participantId);
  const existing = pins[key];

  if (!existing) {
    await savePins({
      ...pins,
      [key]: {
        identitySignPkB64: bundle.identitySignPkB64,
        identityBoxPkB64: bundle.identityBoxPkB64,
        status: "ok",
      },
    });
    return { verified: true, blocked: false };
  }

  const keysMatch =
    existing.identitySignPkB64 === bundle.identitySignPkB64 &&
    existing.identityBoxPkB64 === bundle.identityBoxPkB64;

  if (keysMatch) {
    // Same identity as pinned — preserve existing status (still blocked if
    // the user hasn't explicitly acknowledged a prior change yet).
    return { verified: true, blocked: existing.status === "blocked" };
  }

  // Peer's identity key changed since it was pinned. Block sending until the
  // user explicitly re-verifies the new safety number.
  await savePins({
    ...pins,
    [key]: {
      identitySignPkB64: bundle.identitySignPkB64,
      identityBoxPkB64: bundle.identityBoxPkB64,
      status: "blocked",
    },
  });
  return { verified: true, blocked: true };
}

/**
 * Synchronous check used by tryEncryptOutgoing. Relies on the in-memory pin
 * cache populated by loadPins()/observePeerBundle() — callers must have
 * awaited at least one observePeerBundle() (or another pin operation) for
 * this chat+participant before this reflects persisted state.
 */
export function isPeerBlocked(chatId: ChatId, participantId: ParticipantId): boolean {
  const key = pinKey(chatId, participantId);
  return pinsCache?.[key]?.status === "blocked";
}

/**
 * Explicitly acknowledges a peer's identity-key change (i.e. the user
 * compared and confirmed the new safety number out of band), clearing the
 * send block for this chat+participant.
 */
export async function acknowledgePeerIdentityChange(
  chatId: ChatId,
  participantId: ParticipantId,
): Promise<void> {
  const pins = await loadPins();
  const key = pinKey(chatId, participantId);
  const existing = pins[key];
  if (!existing) return;
  await savePins({ ...pins, [key]: { ...existing, status: "ok" } });
}

// ── One-time prekeys (OTP) — 4-DH X3DH forward-secrecy upgrade ───────────────
// When the server has a one-time prekey available for a peer, the handshake
// becomes true one-time-prekey-backed 4-DH X3DH instead of plain 3-DH (see
// @brnr/crypto's initializeAsInitiator's `remoteOtp` /
// initializeAsResponderFromHandshake's `localOtp` params). Each OTP private
// key must be used at most once — consumeLocalOtp deletes it from local
// storage the instant it's used as a responder, enforcing that invariant on
// this device too (not just via the server's atomic pop).
const OTP_BATCH_SIZE = 20;
const OTP_REPLENISH_WATERMARK = 5;
const OTP_INDEX_KEY = "brnr.web.otp.index";
const otpEntryKey = (otpKeyId: string): string => `brnr.web.otp.entry.${otpKeyId}`;

type StoredOtp = Readonly<{
  otpKeyId: string;
  publicKeyB64: string;
  secretKeyB64: string;
}>;

type OtpIndex = Readonly<{ otpKeyIds: ReadonlyArray<string> }>;

export type OtpBatchEntry = Readonly<{ otpKeyId: string; otpPubKeyB64: string }>;

// In-memory cache, hydrated once from IndexedDB via initOtpStore(), so the
// hot decrypt path (consumeLocalOtp) stays synchronous — mirrors pinsCache's
// cache-first pattern above. Persistence to IndexedDB is best-effort/async
// and never blocks the synchronous read/consume paths.
let otpCache: Map<string, StoredOtp> | null = null;

async function loadOtpCache(): Promise<Map<string, StoredOtp>> {
  if (otpCache) return otpCache;
  const index = (await idbGet<OtpIndex>(OTP_INDEX_KEY)) ?? { otpKeyIds: [] };
  const entries = await Promise.all(
    index.otpKeyIds.map((id) => idbGet<StoredOtp>(otpEntryKey(id))),
  );
  otpCache = new Map(
    entries
      .filter((e): e is StoredOtp => e !== null)
      .map((e) => [e.otpKeyId, e] as const),
  );
  return otpCache;
}

async function persistOtpIndex(cache: Map<string, StoredOtp>): Promise<void> {
  await idbSet(OTP_INDEX_KEY, { otpKeyIds: Array.from(cache.keys()) } satisfies OtpIndex);
}

/**
 * Must be awaited once (e.g. alongside getOrCreateIdentity() at session
 * bootstrap) before localOtpCount()/consumeLocalOtp() are used.
 */
export async function initOtpStore(): Promise<void> {
  await loadOtpCache();
}

/** Synchronous — relies on initOtpStore() having already been awaited. */
export function localOtpCount(): number {
  return otpCache?.size ?? 0;
}

async function generateAndStoreOtpBatch(count: number): Promise<OtpBatchEntry[]> {
  const cache = await loadOtpCache();
  const batch: OtpBatchEntry[] = [];
  for (let i = 0; i < count; i += 1) {
    const kp = nacl.box.keyPair();
    const publicKeyB64 = b64(kp.publicKey);
    // otpKeyId == the public key itself — see otpKeyIdFor()'s doc comment in
    // brnr-api/src/chat/one-time-prekey.repo.ts for why: the publish wire
    // shape never echoes a server-assigned id back to the client, so this
    // device must be able to independently derive the same id the server
    // will use when it later references this key via
    // handshake.recipientOtpKeyId.
    const stored: StoredOtp = {
      otpKeyId: publicKeyB64,
      publicKeyB64,
      secretKeyB64: b64(kp.secretKey),
    };
    cache.set(stored.otpKeyId, stored);
    await idbSet(otpEntryKey(stored.otpKeyId), stored);
    batch.push({ otpKeyId: stored.otpKeyId, otpPubKeyB64: stored.publicKeyB64 });
  }
  await persistOtpIndex(cache);
  return batch;
}

/**
 * Looks up and deletes (delete-on-use) the local secret key for a one-time
 * prekey by id. Synchronous against the in-memory cache since it's called
 * from the synchronous decrypt path — the private key must never be reused,
 * so removal from the cache is immediate; IndexedDB cleanup is best-effort
 * and fired off in the background. Returns null if the id is unknown
 * (already consumed, expired, or never held by this device).
 */
export function consumeLocalOtp(otpKeyId: string): DHPair | null {
  const cache = otpCache;
  if (!cache) return null;
  const stored = cache.get(otpKeyId);
  if (!stored) return null;
  cache.delete(otpKeyId);
  void idbDelete(otpEntryKey(otpKeyId));
  void persistOtpIndex(cache);
  return { publicKeyB64: stored.publicKeyB64, secretKeyB64: stored.secretKeyB64 };
}

/**
 * Publishes a fresh batch of one-time prekeys whenever the locally-tracked
 * pool has dropped below OTP_REPLENISH_WATERMARK. Deliberately uses only the
 * local count, not a server-confirmed remaining count — a client only
 * learns its own pool health when it happens to also request a bundle, so a
 * simple local-count watermark is the more robust signal and avoids coupling
 * replenishment to an unrelated request flow. Returns true when a fresh batch
 * was generated and published, false when the pool was already healthy.
 */
export async function ensureOtpPoolReplenished(
  chatId: ChatId,
  participantId: ParticipantId,
  emit: (event: string, payload: OneTimePrekeysPublishPayload) => void,
): Promise<boolean> {
  await loadOtpCache();
  if (localOtpCount() >= OTP_REPLENISH_WATERMARK) return false;

  const batch = await generateAndStoreOtpBatch(OTP_BATCH_SIZE);
  if (batch.length === 0) return false;

  emit(ChatEvents.OneTimePrekeysPublish, {
    v: 1,
    chatId,
    participantId,
    otpPubKeysB64: batch.map((entry) => entry.otpPubKeyB64),
  });
  return true;
}

// ── Peer OTP cache — bridges PrekeyBundleResponse (useChatSession) to the ──
// initiator handshake path below. A peer's OTP (if the server had one) is
// observed once, when its prekey bundle response arrives, and consumed at
// most once — the moment it's folded into a fresh outgoing session — so it
// can never be reused across sessions.
const peerOtpCache = new Map<string, OtpBatchEntry>();

/** Called from useChatSession.ts when a PrekeyBundleResponse carries an OTP. */
export function cachePeerOtp(peerDeviceId: string, otp: OtpBatchEntry | null): void {
  if (!otp) return;
  peerOtpCache.set(peerDeviceId, otp);
}

function takePeerOtp(peerDeviceId: string): OtpBatchEntry | undefined {
  const otp = peerOtpCache.get(peerDeviceId);
  if (otp) peerOtpCache.delete(peerDeviceId);
  return otp;
}

/**
 * Deterministic, locally-derivable sender-handle binding — mirrors
 * brnr-mobile's readHandle() exactly so a sender on one platform and a
 * receiver on the other independently reconstruct the identical value.
 */
function readHandle(chatId: ChatId, participantId: ParticipantId): string {
  return `${chatId}:${participantId}`;
}

// ── Session state ─────────────────────────────────────────────────────────────
let _identity: WebIdentity | null = null;
let _participantId: ParticipantId | null = null;

export function initWebSession(
  identity: WebIdentity,
  participantId: ParticipantId,
): void {
  _identity = identity;
  _participantId = participantId;
}

function loadState(chatId: ChatId, peerId: string): DoubleRatchetState | null {
  const raw = SS.get(E2EE_STORAGE_KEYS.session(chatId, peerId));
  if (!raw) return null;
  return deserializeState(raw);
}

function saveState(chatId: ChatId, peerId: string, state: DoubleRatchetState): void {
  SS.set(E2EE_STORAGE_KEYS.session(chatId, peerId), serializeState(state));
}

// ── Prekey publish ────────────────────────────────────────────────────────────
export function buildPrekeyPublishPayload(
  chatId: ChatId,
): PrekeyBundlePublishPayload {
  if (!_identity || !_participantId) throw new Error("E2EE not initialized");
  return { v: 1, chatId, participantId: _participantId, bundle: _identity.bundle };
}

// ── Encrypt outgoing ──────────────────────────────────────────────────────────
export type EncryptResult = {
  bodyType: typeof MessageBodyType.E2EE;
  body: string;
  plaintextLenBucket: ReturnType<typeof plaintextByteLenBucket>;
};

export function tryEncryptOutgoing(
  chatId: ChatId,
  plaintext: string,
  peerBundle: DeviceKeyBundleV1 | null,
  peerParticipantId: ParticipantId | null,
  clientMessageId?: UUID,
): EncryptResult | null {
  if (!peerBundle || !_identity || !_participantId) return null;

  // Never derive or continue a session from an unverified bundle.
  if (!verifyDeviceBundle(peerBundle)) return null;

  // Refuse to send while the peer's identity is pinned-but-unverified after
  // a key change (OQ4) — this is enforced here, not just in the UI.
  if (peerParticipantId && isPeerBlocked(chatId, peerParticipantId)) return null;

  const peerId = peerBundle.deviceId;
  let state = loadState(chatId, peerId);
  let handshakeToInclude;

  if (!state) {
    const ephemeralKp = nacl.box.keyPair();
    const ephemeral: DHPair = {
      publicKeyB64: b64(ephemeralKp.publicKey),
      secretKeyB64: b64(ephemeralKp.secretKey),
    };
    const remoteOtp = takePeerOtp(peerId);
    const init = initializeAsInitiator({
      localIdentitySkB64: _identity.boxSkB64,
      localEphemeral: ephemeral,
      remoteIdentityPkB64: peerBundle.identityBoxPkB64,
      remoteSignedPrekeyPkB64: peerBundle.signedPrekeyBoxPkB64,
      ...(remoteOtp
        ? { remoteOtp: { otpKeyId: remoteOtp.otpKeyId, otpPubKeyB64: remoteOtp.otpPubKeyB64 } }
        : {}),
    });
    state = init.state;
    handshakeToInclude = init.handshake;
  }

  const ad = buildAssociatedData({
    chatId,
    senderParticipantId: _participantId,
    senderHandle: readHandle(chatId, _participantId),
    clientMessageId,
  });

  try {
    const result = encryptRatchetMessage({
      state,
      plaintext,
      associatedData: ad,
      includeHandshake: handshakeToInclude,
    });
    saveState(chatId, peerId, result.state);

    return {
      bodyType: MessageBodyType.E2EE,
      body: JSON.stringify(result.message),
      plaintextLenBucket: plaintextByteLenBucket(plaintext),
    };
  } catch {
    return null;
  }
}

// ── Decrypt incoming ──────────────────────────────────────────────────────────
export function tryDecryptIncoming(
  chatId: ChatId,
  envelope: MessageEnvelope,
  identity: WebIdentity,
  /**
   * The peer's participantId as known from the server-attested roster
   * (ServerHello / ParticipantJoined) — NOT read from the message body.
   * BRNR chats are strictly 1:1, so this is unambiguous. Using the message's
   * own claimed `associatedData.senderParticipantId` here would make the AD
   * check below tautological (H-5): a forged envelope could claim any
   * sender and the check would trivially "pass" against its own claim.
   */
  expectedPeerParticipantId: ParticipantId | null,
): string | null {
  if (envelope.bodyType === MessageBodyType.Plaintext) return envelope.body;
  if (envelope.bodyType !== MessageBodyType.E2EE) return null;
  if (!expectedPeerParticipantId) return null;

  let message: E2eeDoubleRatchetMessage;
  try {
    message = JSON.parse(envelope.body) as E2eeDoubleRatchetMessage;
  } catch {
    return null;
  }

  const peerId = envelope.senderDeviceId;
  let state = loadState(chatId, peerId);

  // Responder path — initialize from handshake when no session exists
  if (!state && message.handshake) {
    try {
      const spkPair: DHPair = {
        publicKeyB64: identity.bundle.signedPrekeyBoxPkB64,
        secretKeyB64: identity.spkSkB64,
      };
      const otpKeyId = message.handshake.recipientOtpKeyId;
      const localOtp = otpKeyId ? (consumeLocalOtp(otpKeyId) ?? undefined) : undefined;
      state = initializeAsResponderFromHandshake({
        localIdentitySkB64: identity.boxSkB64,
        localSignedPrekey: spkPair,
        handshake: message.handshake,
        sessionId: message.sessionId,
        ...(localOtp ? { localOtp } : {}),
      });
    } catch {
      return null;
    }
  }

  if (!state) return null;

  const ad = buildAssociatedData({
    chatId,
    senderParticipantId: expectedPeerParticipantId,
    senderHandle: readHandle(chatId, expectedPeerParticipantId),
    // clientMessageId/messageId are sender-chosen correlation tags, not
    // identity claims — reading them from the message is required to derive
    // the matching message key at all (see deriveBoundMessageKey), unlike
    // senderParticipantId/senderHandle above which must never be trusted
    // from the message itself.
    clientMessageId: message.associatedData?.clientMessageId,
    messageId: message.associatedData?.messageId,
  });

  try {
    const result = decryptRatchetMessage({
      state,
      message,
      expectedAssociatedData: ad,
    });
    saveState(chatId, peerId, result.state);
    return result.plaintext;
  } catch {
    return null;
  }
}

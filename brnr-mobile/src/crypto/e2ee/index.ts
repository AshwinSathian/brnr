import type {
  ChatId,
  DeviceKeyBundleV1,
  DeviceKeyBundleV1_1,
  E2eeSenderKeyMessageV1,
  KeySharePayloadV1,
  KeyShareRequestPayloadV1,
  MessageLenBucket,
  MessageEnvelope,
  ParticipantId,
} from "@brnr/contracts";
import {
  E2eeDeviceBundleSigPayloadVersion,
  E2eeSuite,
  MessageBodyType,
  getLenBucket,
} from "@brnr/contracts";
import * as SecureStore from "expo-secure-store";
import nacl from "tweetnacl";
import * as naclUtil from "tweetnacl-util";
import { sessionStore } from "../../state/session";

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

const SECURE_KEYS = {
  identitySignPkB64: "brnr.e2ee.identity.signPk",
  identitySignSkB64: "brnr.e2ee.identity.signSk",
  identityBoxPkB64: "brnr.e2ee.identity.boxPk",
  identityBoxSkB64: "brnr.e2ee.identity.boxSk",
  signedPrekeyBoxPkB64: "brnr.e2ee.identity.signedPrekeyPk",
  signedPrekeyBoxSkB64: "brnr.e2ee.identity.signedPrekeySk",
  signedPrekeySigB64: "brnr.e2ee.identity.signedPrekeySig",
  signedPrekeyCreatedAt: "brnr.e2ee.identity.signedPrekeyCreatedAt",
} as const;

const CHAT_KEYS = {
  participantId: (chatId: ChatId) => `brnr.chat.participant.${chatId}`,
  pins: (chatId: ChatId) => `brnr.e2ee.pins.${chatId}`,
  sender: (chatId: ChatId) => `brnr.e2ee.sender.${chatId}`,
  recv: (chatId: ChatId) => `brnr.e2ee.recv.${chatId}`,
} as const;

export const E2EE_LIMITS = {
  MAX_SKIPPED_KEYS: 256,
  MAX_COUNTER_GAP: 4096,
} as const;

export const E2EE_ERRORS = {
  InvalidCounter: "E2EE_INVALID_COUNTER",
  CounterTooOldOrReplayed: "E2EE_COUNTER_TOO_OLD_OR_REPLAYED",
  CounterGapTooLarge: "E2EE_COUNTER_GAP_TOO_LARGE",
} as const;

export const E2EE_PADDING = {
  VERSION: 1,
  MODE_NONE: "none",
  ENABLED: false,
} as const;

type DeviceIdentity = Readonly<{
  deviceId: string;
  identitySignPkB64: string;
  identitySignSkB64: string;
  identityBoxPkB64: string;
  identityBoxSkB64: string;
  signedPrekeyBoxPkB64: string;
  signedPrekeyBoxSkB64: string;
  signedPrekeySigB64: string;
  signedPrekeyCreatedAt: string;
}>;

type PinEntry = Readonly<{
  identitySignPkB64: string;
  identityBoxPkB64: string;
  status: "ok" | "identity_changed";
}>;

type PinsStore = Readonly<{
  pins: Record<string, PinEntry>;
}>;

type LegacyPinEntry = Readonly<{
  identitySignPkB64: string;
  identityBoxPkB64?: string;
  status?: "ok" | "identity_changed";
}>;

type LegacyPinsStore = Readonly<{
  pins: Record<string, LegacyPinEntry>;
}>;

const BundleVerificationMode = {
  V1_1: "v1_1",
  LegacyV1: "legacy_v1",
} as const;

export type BundleVerificationMode =
  (typeof BundleVerificationMode)[keyof typeof BundleVerificationMode];

type BundleVerificationResult = Readonly<
  | {
      ok: true;
      verificationMode: BundleVerificationMode;
    }
  | {
      ok: false;
    }
>;

export type SenderState = Readonly<{
  chatEpoch: number;
  senderKeyB64: string;
  senderChainKeyB64: string;
  senderKeyId: string;
  counter: number;
}>;

type RecvKeyEntry = Readonly<{
  chatEpoch: number;
  senderDeviceId: string;
  senderKeyId: string;
  senderKeyB64: string;
}>;

type ReceiverChainState = Readonly<{
  lastDerivedCounter: number;
  chainKeyB64: string;
  skipped: Record<string, string>;
  skippedOrder: number[];
  updatedAt: number;
}>;

type RecvStore = Readonly<{
  keys: Record<string, RecvKeyEntry>;
  receiverChains: Record<string, ReceiverChainState>;
}>;

type LegacyRecvStore = Readonly<{
  keys: Record<string, RecvKeyEntry>;
}>;

type RequestedKeyDescriptor = Readonly<{
  neededChatEpoch: number;
  neededSenderDeviceId: string;
  neededSenderKeyId: string;
}>;

type ParsedKeyDescriptor = Readonly<{
  chatEpoch: number;
  senderDeviceId: string;
  senderKeyId: string;
}>;

function readOwnDeviceId(): string {
  const deviceId = sessionStore.getSnapshot().deviceId;
  if (!deviceId) throw new Error("DEVICE_ID_UNAVAILABLE");
  return deviceId;
}

function b64ToBytes(v: string): Uint8Array {
  return naclUtil.decodeBase64(v);
}

function bytesToB64(v: Uint8Array): string {
  return naclUtil.encodeBase64(v);
}

function utf8ToBytes(v: string): Uint8Array {
  return naclUtil.decodeUTF8(v);
}

function bytesToUtf8(v: Uint8Array): string {
  return naclUtil.encodeUTF8(v);
}

function toBase64Url(b64: string): string {
  return b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function nowIso(): string {
  return new Date().toISOString();
}

function readCounterBytes(counter: number): Uint8Array {
  const b = new Uint8Array(8);
  let v = counter >>> 0;
  for (let i = 7; i >= 4; i -= 1) {
    b[i] = v & 0xff;
    v >>>= 8;
  }
  return b;
}

function concatBytes(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

function hash32(input: Uint8Array): Uint8Array {
  return nacl.hash(input).slice(0, 32);
}

function deriveBaseChain(senderKey: Uint8Array): Uint8Array {
  return hash32(concatBytes(senderKey, utf8ToBytes("chain-v1")));
}

function advanceChain(chainKey: Uint8Array, counter: number): Uint8Array {
  return hash32(concatBytes(chainKey, readCounterBytes(counter)));
}

function deriveMsgKey(chainKey: Uint8Array, counter: number): Uint8Array {
  return hash32(concatBytes(concatBytes(chainKey, readCounterBytes(counter)), utf8ToBytes("msg-v1")));
}

function computeSenderKeyId(senderKey: Uint8Array): string {
  return bytesToB64(senderKey.slice(0, 8));
}

async function readJson<T>(key: string, fallback: T): Promise<T> {
  const raw = await SecureStore.getItemAsync(key);
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function writeJson<T>(key: string, value: T): Promise<void> {
  await SecureStore.setItemAsync(key, JSON.stringify(value));
}

export async function getOrCreateChatParticipantId(
  chatId: ChatId,
): Promise<ParticipantId> {
  const key = CHAT_KEYS.participantId(chatId);
  const existing = await SecureStore.getItemAsync(key);
  if (existing) return existing;
  const participantId = toBase64Url(bytesToB64(nacl.randomBytes(18)));
  await SecureStore.setItemAsync(key, participantId);
  return participantId;
}

function verifyLegacyBundleSignature(bundle: DeviceKeyBundleV1): boolean {
  return nacl.sign.detached.verify(
    b64ToBytes(bundle.signedPrekeyBoxPkB64),
    b64ToBytes(bundle.signedPrekeySigB64),
    b64ToBytes(bundle.identitySignPkB64),
  );
}

export function buildDeviceBundleSigningPayload(
  bundle: DeviceKeyBundleV1 | DeviceKeyBundleV1_1,
): Uint8Array {
  const canonical = JSON.stringify({
    v: bundle.v,
    deviceId: bundle.deviceId,
    createdAt: bundle.createdAt,
    identitySignPkB64: bundle.identitySignPkB64,
    identityBoxPkB64: bundle.identityBoxPkB64,
    signedPrekeyBoxPkB64: bundle.signedPrekeyBoxPkB64,
  });
  return utf8ToBytes(canonical);
}

function signDeviceBundlePayload(
  bundle: DeviceKeyBundleV1 | DeviceKeyBundleV1_1,
  identitySignSkB64: string,
): string {
  return bytesToB64(
    nacl.sign.detached(
      buildDeviceBundleSigningPayload(bundle),
      b64ToBytes(identitySignSkB64),
    ),
  );
}

function verifyV1_1BundleSignature(bundle: DeviceKeyBundleV1): boolean {
  return nacl.sign.detached.verify(
    buildDeviceBundleSigningPayload(bundle),
    b64ToBytes(bundle.signedPrekeySigB64),
    b64ToBytes(bundle.identitySignPkB64),
  );
}

export function verifyDeviceBundle(bundle: DeviceKeyBundleV1): BundleVerificationResult {
  if (bundle.v !== 1) return { ok: false };
  const declaredPayloadVersion = bundle.bundleSigPayloadV;
  const v1_1Valid = verifyV1_1BundleSignature(bundle);

  if (v1_1Valid) {
    return { ok: true, verificationMode: BundleVerificationMode.V1_1 };
  }

  if (
    declaredPayloadVersion !== E2eeDeviceBundleSigPayloadVersion.V1_1 &&
    verifyLegacyBundleSignature(bundle)
  ) {
    return { ok: true, verificationMode: BundleVerificationMode.LegacyV1 };
  }

  return { ok: false };
}

export function isValidBundle(bundle: DeviceKeyBundleV1): boolean {
  return verifyDeviceBundle(bundle).ok;
}

async function maybeRotateSignedPrekey(params: {
  deviceId: string;
  identitySignPkB64: string;
  identityBoxPkB64: string;
  identitySignSkB64: string;
}): Promise<void> {
  const createdAt = await SecureStore.getItemAsync(SECURE_KEYS.signedPrekeyCreatedAt);
  const createdMs = createdAt ? Date.parse(createdAt) : Number.NaN;
  const expired = !Number.isFinite(createdMs) || Date.now() - createdMs >= SEVEN_DAYS_MS;
  if (!expired) return;

  const signedPrekey = nacl.box.keyPair();
  const created = nowIso();
  const unsignedBundle: DeviceKeyBundleV1_1 = {
    v: 1,
    bundleSigPayloadV: E2eeDeviceBundleSigPayloadVersion.V1_1,
    deviceId: params.deviceId,
    identitySignPkB64: params.identitySignPkB64,
    identityBoxPkB64: params.identityBoxPkB64,
    signedPrekeyBoxPkB64: bytesToB64(signedPrekey.publicKey),
    signedPrekeySigB64: "",
    createdAt: created,
  };
  const sig = signDeviceBundlePayload(unsignedBundle, params.identitySignSkB64);

  await Promise.all([
    SecureStore.setItemAsync(
      SECURE_KEYS.signedPrekeyBoxPkB64,
      bytesToB64(signedPrekey.publicKey),
    ),
    SecureStore.setItemAsync(
      SECURE_KEYS.signedPrekeyBoxSkB64,
      bytesToB64(signedPrekey.secretKey),
    ),
    SecureStore.setItemAsync(SECURE_KEYS.signedPrekeySigB64, sig),
    SecureStore.setItemAsync(SECURE_KEYS.signedPrekeyCreatedAt, created),
  ]);
}

export async function initDeviceIdentity(): Promise<DeviceIdentity> {
  const deviceId = readOwnDeviceId();

  let identitySignPkB64 = await SecureStore.getItemAsync(SECURE_KEYS.identitySignPkB64);
  let identitySignSkB64 = await SecureStore.getItemAsync(SECURE_KEYS.identitySignSkB64);
  let identityBoxPkB64 = await SecureStore.getItemAsync(SECURE_KEYS.identityBoxPkB64);
  let identityBoxSkB64 = await SecureStore.getItemAsync(SECURE_KEYS.identityBoxSkB64);

  if (!identitySignPkB64 || !identitySignSkB64) {
    const kp = nacl.sign.keyPair();
    identitySignPkB64 = bytesToB64(kp.publicKey);
    identitySignSkB64 = bytesToB64(kp.secretKey);
    await Promise.all([
      SecureStore.setItemAsync(SECURE_KEYS.identitySignPkB64, identitySignPkB64),
      SecureStore.setItemAsync(SECURE_KEYS.identitySignSkB64, identitySignSkB64),
    ]);
  }

  if (!identityBoxPkB64 || !identityBoxSkB64) {
    const kp = nacl.box.keyPair();
    identityBoxPkB64 = bytesToB64(kp.publicKey);
    identityBoxSkB64 = bytesToB64(kp.secretKey);
    await Promise.all([
      SecureStore.setItemAsync(SECURE_KEYS.identityBoxPkB64, identityBoxPkB64),
      SecureStore.setItemAsync(SECURE_KEYS.identityBoxSkB64, identityBoxSkB64),
    ]);
  }

  if (!identitySignPkB64 || !identitySignSkB64 || !identityBoxPkB64 || !identityBoxSkB64) {
    throw new Error("DEVICE_IDENTITY_UNAVAILABLE");
  }

  await maybeRotateSignedPrekey({
    deviceId,
    identitySignPkB64,
    identityBoxPkB64,
    identitySignSkB64,
  });

  let signedPrekeyBoxPkB64 = await SecureStore.getItemAsync(SECURE_KEYS.signedPrekeyBoxPkB64);
  let signedPrekeyBoxSkB64 = await SecureStore.getItemAsync(SECURE_KEYS.signedPrekeyBoxSkB64);
  let signedPrekeySigB64 = await SecureStore.getItemAsync(SECURE_KEYS.signedPrekeySigB64);
  let signedPrekeyCreatedAt = await SecureStore.getItemAsync(SECURE_KEYS.signedPrekeyCreatedAt);

  if (
    !signedPrekeyBoxPkB64 ||
    !signedPrekeyBoxSkB64 ||
    !signedPrekeySigB64 ||
    !signedPrekeyCreatedAt
  ) {
    await maybeRotateSignedPrekey({
      deviceId,
      identitySignPkB64,
      identityBoxPkB64,
      identitySignSkB64,
    });
    signedPrekeyBoxPkB64 = (await SecureStore.getItemAsync(SECURE_KEYS.signedPrekeyBoxPkB64)) ?? "";
    signedPrekeyBoxSkB64 = (await SecureStore.getItemAsync(SECURE_KEYS.signedPrekeyBoxSkB64)) ?? "";
    signedPrekeySigB64 = (await SecureStore.getItemAsync(SECURE_KEYS.signedPrekeySigB64)) ?? "";
    signedPrekeyCreatedAt =
      (await SecureStore.getItemAsync(SECURE_KEYS.signedPrekeyCreatedAt)) ?? nowIso();
  }

  return {
    deviceId,
    identitySignPkB64,
    identitySignSkB64,
    identityBoxPkB64,
    identityBoxSkB64,
    signedPrekeyBoxPkB64,
    signedPrekeyBoxSkB64,
    signedPrekeySigB64,
    signedPrekeyCreatedAt,
  };
}

export async function getDeviceBundle(): Promise<DeviceKeyBundleV1> {
  const id = await initDeviceIdentity();
  const bundleToSign: DeviceKeyBundleV1_1 = {
    v: 1,
    bundleSigPayloadV: E2eeDeviceBundleSigPayloadVersion.V1_1,
    deviceId: id.deviceId,
    identitySignPkB64: id.identitySignPkB64,
    identityBoxPkB64: id.identityBoxPkB64,
    signedPrekeyBoxPkB64: id.signedPrekeyBoxPkB64,
    signedPrekeySigB64: "",
    createdAt: id.signedPrekeyCreatedAt,
  };
  const sig = signDeviceBundlePayload(bundleToSign, id.identitySignSkB64);
  if (sig !== id.signedPrekeySigB64) {
    await SecureStore.setItemAsync(SECURE_KEYS.signedPrekeySigB64, sig);
  }
  return {
    v: 1,
    bundleSigPayloadV: E2eeDeviceBundleSigPayloadVersion.V1_1,
    deviceId: id.deviceId,
    identitySignPkB64: id.identitySignPkB64,
    identityBoxPkB64: id.identityBoxPkB64,
    signedPrekeyBoxPkB64: id.signedPrekeyBoxPkB64,
    signedPrekeySigB64: sig,
    createdAt: id.signedPrekeyCreatedAt,
  };
}

function migratePinsStore(
  store: LegacyPinsStore,
): Readonly<{ store: PinsStore; migrated: boolean }> {
  const nextPins: Record<string, PinEntry> = {};
  let migrated = false;
  for (const [deviceId, entry] of Object.entries(store.pins)) {
    if (entry.identityBoxPkB64 === undefined || entry.status === undefined) {
      migrated = true;
    }
    nextPins[deviceId] = {
      identitySignPkB64: entry.identitySignPkB64,
      identityBoxPkB64: entry.identityBoxPkB64 ?? "",
      status: entry.status ?? "ok",
    };
  }
  return { store: { pins: nextPins }, migrated };
}

export async function pinOrWarnDevice(
  chatId: ChatId,
  participantId: ParticipantId,
  deviceBundle: DeviceKeyBundleV1,
): Promise<{ ok: boolean; warning?: string }> {
  if (!isValidBundle(deviceBundle)) {
    return { ok: false, warning: `Invalid device key bundle for ${deviceBundle.deviceId}` };
  }

  const migratedStore = migratePinsStore(
    await readJson<LegacyPinsStore>(CHAT_KEYS.pins(chatId), { pins: {} }),
  );
  const store = migratedStore.store;
  if (migratedStore.migrated) {
    await writeJson(CHAT_KEYS.pins(chatId), store);
  }
  const existing = store.pins[participantId];

  if (!existing) {
    const next: PinsStore = {
      pins: {
        ...store.pins,
        [participantId]: {
          identitySignPkB64: deviceBundle.identitySignPkB64,
          identityBoxPkB64: deviceBundle.identityBoxPkB64,
          status: "ok",
        },
      },
    };
    await writeJson(CHAT_KEYS.pins(chatId), next);
    return { ok: true };
  }

  if (
    existing.identitySignPkB64 === deviceBundle.identitySignPkB64 &&
    existing.identityBoxPkB64.length === 0
  ) {
    const next: PinsStore = {
      pins: {
        ...store.pins,
        [participantId]: {
          identitySignPkB64: deviceBundle.identitySignPkB64,
          identityBoxPkB64: deviceBundle.identityBoxPkB64,
          status: "ok",
        },
      },
    };
    await writeJson(CHAT_KEYS.pins(chatId), next);
    return { ok: true };
  }

  if (
    existing.identitySignPkB64 !== deviceBundle.identitySignPkB64 ||
    existing.identityBoxPkB64 !== deviceBundle.identityBoxPkB64
  ) {
    const next: PinsStore = {
      pins: {
        ...store.pins,
        [participantId]: {
          identitySignPkB64: deviceBundle.identitySignPkB64,
          identityBoxPkB64: deviceBundle.identityBoxPkB64,
          status: "identity_changed",
        },
      },
    };
    await writeJson(CHAT_KEYS.pins(chatId), next);
    return {
      ok: false,
      warning: "A participant's security identity changed. Messages may be intercepted.",
    };
  }

  return { ok: true };
}

export async function ensureSenderState(chatId: ChatId): Promise<SenderState> {
  const existing = await readJson<SenderState | null>(CHAT_KEYS.sender(chatId), null);
  if (existing) return existing;

  const senderKey = nacl.randomBytes(32);
  const senderChainKey = deriveBaseChain(senderKey);
  const state: SenderState = {
    chatEpoch: 1,
    senderKeyB64: bytesToB64(senderKey),
    senderChainKeyB64: bytesToB64(senderChainKey),
    senderKeyId: computeSenderKeyId(senderKey),
    counter: 0,
  };

  await writeJson(CHAT_KEYS.sender(chatId), state);
  return state;
}

export async function rotateChatEpoch(chatId: ChatId): Promise<SenderState> {
  const current = await ensureSenderState(chatId);
  const senderKey = nacl.randomBytes(32);
  const senderChainKey = deriveBaseChain(senderKey);
  const next: SenderState = {
    chatEpoch: current.chatEpoch + 1,
    senderKeyB64: bytesToB64(senderKey),
    senderChainKeyB64: bytesToB64(senderChainKey),
    senderKeyId: computeSenderKeyId(senderKey),
    counter: 0,
  };
  await writeJson(CHAT_KEYS.sender(chatId), next);
  return next;
}

export async function encryptOutgoing(
  chatId: ChatId,
  plaintext: string,
): Promise<{
  bodyType: typeof MessageBodyType.E2EEv1;
  body: string;
  plaintextLenBucket: MessageLenBucket;
  pendingPlaintext: string;
}> {
  const sender = await ensureSenderState(chatId);

  const nextCounter = sender.counter + 1;
  const nextChainKey = advanceChain(
    b64ToBytes(sender.senderChainKeyB64),
    nextCounter,
  );
  const msgKey = deriveMsgKey(nextChainKey, nextCounter);

  const nonce = nacl.randomBytes(nacl.secretbox.nonceLength);
  // Metadata minimization v1 intentionally uses bucketing without padding.
  // TODO: enable safe reversible padding in a future protocol revision.
  const plaintextBytes = utf8ToBytes(plaintext);
  const cipher = nacl.secretbox(plaintextBytes, nonce, msgKey);

  const bodyObj: E2eeSenderKeyMessageV1 = {
    v: 1,
    suite: E2eeSuite.SenderKeyV1,
    chatEpoch: sender.chatEpoch,
    senderDeviceId: readOwnDeviceId(),
    senderKeyId: sender.senderKeyId,
    counter: nextCounter,
    nonceB64: bytesToB64(nonce),
    ciphertextB64: bytesToB64(cipher),
  };

  const nextState: SenderState = {
    ...sender,
    senderChainKeyB64: bytesToB64(nextChainKey),
    counter: nextCounter,
  };
  await writeJson(CHAT_KEYS.sender(chatId), nextState);

  return {
    bodyType: MessageBodyType.E2EEv1,
    body: JSON.stringify(bodyObj),
    plaintextLenBucket: getLenBucket(plaintextBytes.length),
    pendingPlaintext: plaintext,
  };
}

function parseE2eeBody(body: string): E2eeSenderKeyMessageV1 | null {
  try {
    const parsed = JSON.parse(body) as Partial<E2eeSenderKeyMessageV1>;
    if (parsed.v !== 1) return null;
    if (parsed.suite !== E2eeSuite.SenderKeyV1) return null;
    if (typeof parsed.chatEpoch !== "number") return null;
    if (typeof parsed.senderDeviceId !== "string") return null;
    if (typeof parsed.senderKeyId !== "string") return null;
    if (typeof parsed.counter !== "number") return null;
    if (!Number.isInteger(parsed.counter) || parsed.counter < 1) return null;
    if (typeof parsed.nonceB64 !== "string") return null;
    if (typeof parsed.ciphertextB64 !== "string") return null;
    return parsed as E2eeSenderKeyMessageV1;
  } catch {
    return null;
  }
}

function recvKeyComposite(
  chatEpoch: number,
  senderDeviceId: string,
  senderKeyId: string,
): string {
  return `${chatEpoch}:${senderDeviceId}:${senderKeyId}`;
}

function getEmptyRecvStore(): RecvStore {
  return {
    keys: {},
    receiverChains: {},
  };
}

function normalizeRecvStore(
  store: Partial<RecvStore> | LegacyRecvStore,
): RecvStore {
  const maybeReceiverChains =
    "receiverChains" in store ? store.receiverChains : undefined;
  return {
    keys: store.keys ?? {},
    receiverChains: maybeReceiverChains ?? {},
  };
}

async function readRecvStore(chatId: ChatId): Promise<RecvStore> {
  const raw = await readJson<Partial<RecvStore> | LegacyRecvStore>(
    CHAT_KEYS.recv(chatId),
    getEmptyRecvStore(),
  );
  return normalizeRecvStore(raw);
}

function nowMs(): number {
  return Date.now();
}

function getOrInitReceiverState(senderKey: Uint8Array, state?: ReceiverChainState): ReceiverChainState {
  if (state) return state;
  return {
    lastDerivedCounter: 0,
    chainKeyB64: bytesToB64(deriveBaseChain(senderKey)),
    skipped: {},
    skippedOrder: [],
    updatedAt: nowMs(),
  };
}

function evictSkippedIfNeeded(
  skipped: Record<string, string>,
  skippedOrder: number[],
): void {
  while (skippedOrder.length > E2EE_LIMITS.MAX_SKIPPED_KEYS) {
    const evicted = skippedOrder.shift();
    if (evicted === undefined) return;
    delete skipped[String(evicted)];
  }
}

function upsertSkippedKey(
  skipped: Record<string, string>,
  skippedOrder: number[],
  counter: number,
  msgKeyB64: string,
): void {
  const key = String(counter);
  if (skipped[key] !== undefined) {
    const priorIdx = skippedOrder.indexOf(counter);
    if (priorIdx >= 0) {
      skippedOrder.splice(priorIdx, 1);
    }
  }
  skipped[key] = msgKeyB64;
  skippedOrder.push(counter);
  evictSkippedIfNeeded(skipped, skippedOrder);
}

function removeSkippedKey(
  skipped: Record<string, string>,
  skippedOrder: number[],
  counter: number,
): string | null {
  const key = String(counter);
  const msgKeyB64 = skipped[key];
  if (msgKeyB64 === undefined) return null;
  delete skipped[key];
  const idx = skippedOrder.indexOf(counter);
  if (idx >= 0) {
    skippedOrder.splice(idx, 1);
  }
  return msgKeyB64;
}

export function deriveMsgKeyAtCounter(
  senderKey: Uint8Array,
  state: ReceiverChainState | undefined,
  targetCounter: number,
): Readonly<{ msgKey: Uint8Array; nextState: ReceiverChainState }> {
  const currentState = getOrInitReceiverState(senderKey, state);
  if (!Number.isInteger(targetCounter) || targetCounter < 1) {
    throw new Error(E2EE_ERRORS.InvalidCounter);
  }

  const skipped = { ...currentState.skipped };
  const skippedOrder = [...currentState.skippedOrder];

  if (targetCounter <= currentState.lastDerivedCounter) {
    const cached = removeSkippedKey(skipped, skippedOrder, targetCounter);
    if (!cached) {
      throw new Error(E2EE_ERRORS.CounterTooOldOrReplayed);
    }
    return {
      msgKey: b64ToBytes(cached),
      nextState: {
        ...currentState,
        skipped,
        skippedOrder,
        updatedAt: nowMs(),
      },
    };
  }

  const gap = targetCounter - currentState.lastDerivedCounter;
  if (gap > E2EE_LIMITS.MAX_COUNTER_GAP) {
    throw new Error(E2EE_ERRORS.CounterGapTooLarge);
  }

  let chain = b64ToBytes(currentState.chainKeyB64);
  let msgKey: Uint8Array | null = null;
  for (let counter = currentState.lastDerivedCounter + 1; counter <= targetCounter; counter += 1) {
    chain = advanceChain(chain, counter);
    const candidate = deriveMsgKey(chain, counter);
    if (counter === targetCounter) {
      msgKey = candidate;
    } else {
      upsertSkippedKey(skipped, skippedOrder, counter, bytesToB64(candidate));
    }
  }

  if (!msgKey) {
    throw new Error(E2EE_ERRORS.InvalidCounter);
  }

  return {
    msgKey,
    nextState: {
      lastDerivedCounter: targetCounter,
      chainKeyB64: bytesToB64(chain),
      skipped,
      skippedOrder,
      updatedAt: nowMs(),
    },
  };
}

async function getSenderKeyForIncoming(
  chatId: ChatId,
  parsed: E2eeSenderKeyMessageV1,
): Promise<Uint8Array | null> {
  const own = readOwnDeviceId();
  if (parsed.senderDeviceId === own) {
    const sender = await ensureSenderState(chatId);
    if (
      sender.chatEpoch === parsed.chatEpoch &&
      sender.senderKeyId === parsed.senderKeyId
    ) {
      return b64ToBytes(sender.senderKeyB64);
    }
    return null;
  }

  const recv = await readRecvStore(chatId);
  const key = recv.keys[
    recvKeyComposite(parsed.chatEpoch, parsed.senderDeviceId, parsed.senderKeyId)
  ];
  if (!key) return null;
  return b64ToBytes(key.senderKeyB64);
}

export async function tryDecryptIncoming(
  chatId: ChatId,
  messageEnvelope: MessageEnvelope,
): Promise<string | null> {
  if (messageEnvelope.bodyType === MessageBodyType.Plaintext) {
    return messageEnvelope.body;
  }

  if (messageEnvelope.bodyType !== MessageBodyType.E2EEv1) {
    return null;
  }

  const parsed = parseE2eeBody(messageEnvelope.body);
  if (!parsed) return null;

  const senderKey = await getSenderKeyForIncoming(chatId, parsed);
  if (!senderKey) return null;

  const recv = await readRecvStore(chatId);
  const chainId = recvKeyComposite(parsed.chatEpoch, parsed.senderDeviceId, parsed.senderKeyId);
  let derived: Readonly<{ msgKey: Uint8Array; nextState: ReceiverChainState }>;
  try {
    derived = deriveMsgKeyAtCounter(
      senderKey,
      recv.receiverChains[chainId],
      parsed.counter,
    );
  } catch {
    return null;
  }

  const nonce = b64ToBytes(parsed.nonceB64);
  const ciphertext = b64ToBytes(parsed.ciphertextB64);
  const plain = nacl.secretbox.open(ciphertext, nonce, derived.msgKey);
  if (!plain) return null;

  await writeJson(CHAT_KEYS.recv(chatId), {
    ...recv,
    receiverChains: {
      ...recv.receiverChains,
      [chainId]: derived.nextState,
    },
  });

  return bytesToUtf8(plain);
}

export async function handleKeyShare(
  chatId: ChatId,
  ownParticipantId: ParticipantId,
  payload: KeySharePayloadV1,
): Promise<void> {
  if (payload.toParticipantId !== ownParticipantId) return;
  const identity = await initDeviceIdentity();

  const recv = await readRecvStore(chatId);
  const senderIdentityPk = b64ToBytes(payload.senderIdentityBoxPkB64);
  const signedPrekeySk = b64ToBytes(identity.signedPrekeyBoxSkB64);

  const nextKeys: Record<string, RecvKeyEntry> = { ...recv.keys };
  const nextReceiverChains: Record<string, ReceiverChainState> = { ...recv.receiverChains };

  for (const item of payload.items) {
    const plain = nacl.box.open(
      b64ToBytes(item.ciphertextB64),
      b64ToBytes(item.nonceB64),
      senderIdentityPk,
      signedPrekeySk,
    );
    if (!plain || plain.length !== 32) continue;

    const entry: RecvKeyEntry = {
      chatEpoch: item.chatEpoch,
      senderDeviceId: item.senderDeviceId,
      senderKeyId: item.senderKeyId,
      senderKeyB64: bytesToB64(plain),
    };
    const chainId = recvKeyComposite(item.chatEpoch, item.senderDeviceId, item.senderKeyId);
    nextKeys[chainId] = entry;
    nextReceiverChains[chainId] = getOrInitReceiverState(plain);
  }

  await writeJson(CHAT_KEYS.recv(chatId), {
    keys: nextKeys,
    receiverChains: nextReceiverChains,
  });
}

async function lookupShareableKey(
  chatId: ChatId,
  needed: RequestedKeyDescriptor,
): Promise<RecvKeyEntry | null> {
  const own = await ensureSenderState(chatId);
  const ownDeviceId = readOwnDeviceId();
  if (
    needed.neededSenderDeviceId === ownDeviceId &&
    needed.neededChatEpoch === own.chatEpoch &&
    needed.neededSenderKeyId === own.senderKeyId
  ) {
    return {
      chatEpoch: own.chatEpoch,
      senderDeviceId: ownDeviceId,
      senderKeyId: own.senderKeyId,
      senderKeyB64: own.senderKeyB64,
    };
  }

  const recv = await readRecvStore(chatId);
  return (
    recv.keys[
      recvKeyComposite(
        needed.neededChatEpoch,
        needed.neededSenderDeviceId,
        needed.neededSenderKeyId,
      )
    ] ?? null
  );
}

export async function buildKeyShareForRecipient(
  chatId: ChatId,
  fromParticipantId: ParticipantId,
  toParticipantId: ParticipantId,
  recipientBundle: DeviceKeyBundleV1,
  requested?: RequestedKeyDescriptor,
): Promise<KeySharePayloadV1 | null> {
  if (!isValidBundle(recipientBundle)) return null;

  const ownIdentity = await initDeviceIdentity();
  const toShare: RecvKeyEntry[] = [];

  if (requested) {
    const item = await lookupShareableKey(chatId, requested);
    if (!item) return null;
    toShare.push(item);
  } else {
    const ownSender = await ensureSenderState(chatId);
    toShare.push({
      chatEpoch: ownSender.chatEpoch,
      senderDeviceId: ownIdentity.deviceId,
      senderKeyId: ownSender.senderKeyId,
      senderKeyB64: ownSender.senderKeyB64,
    });
  }

  const recipientPrekeyPk = b64ToBytes(recipientBundle.signedPrekeyBoxPkB64);
  const senderIdentitySk = b64ToBytes(ownIdentity.identityBoxSkB64);

  const items: KeySharePayloadV1["items"] = toShare.map((entry) => {
    const nonce = nacl.randomBytes(nacl.box.nonceLength);
    const ciphertext = nacl.box(
      b64ToBytes(entry.senderKeyB64),
      nonce,
      recipientPrekeyPk,
      senderIdentitySk,
    );

    return {
      chatEpoch: entry.chatEpoch,
      senderDeviceId: entry.senderDeviceId,
      senderKeyId: entry.senderKeyId,
      nonceB64: bytesToB64(nonce),
      ciphertextB64: bytesToB64(ciphertext),
    };
  });

  return {
    v: 1,
    chatId,
    fromParticipantId,
    toParticipantId,
    senderIdentityBoxPkB64: ownIdentity.identityBoxPkB64,
    recipientSignedPrekeyBoxPkB64: recipientBundle.signedPrekeyBoxPkB64,
    createdAt: nowIso(),
    items,
  };
}

export function extractKeyDescriptorFromEnvelope(
  env: MessageEnvelope,
): ParsedKeyDescriptor | null {
  if (env.bodyType !== MessageBodyType.E2EEv1) return null;
  const parsed = parseE2eeBody(env.body);
  if (!parsed) return null;
  return {
    chatEpoch: parsed.chatEpoch,
    senderDeviceId: parsed.senderDeviceId,
    senderKeyId: parsed.senderKeyId,
  };
}

export async function buildKeyShareRequestFromEnvelope(
  chatId: ChatId,
  requesterParticipantId: ParticipantId,
  env: MessageEnvelope,
): Promise<KeyShareRequestPayloadV1 | null> {
  const needed = extractKeyDescriptorFromEnvelope(env);
  if (!needed) return null;

  const bundle = await getDeviceBundle();
  return {
    v: 1,
    chatId,
    requesterParticipantId,
    neededChatEpoch: needed.chatEpoch,
    neededSenderDeviceId: needed.senderDeviceId,
    neededSenderKeyId: needed.senderKeyId,
    requesterBundle: bundle,
  };
}

export async function clearChatSecrets(chatId: ChatId): Promise<void> {
  await Promise.all([
    SecureStore.deleteItemAsync(CHAT_KEYS.participantId(chatId)),
    SecureStore.deleteItemAsync(CHAT_KEYS.pins(chatId)),
    SecureStore.deleteItemAsync(CHAT_KEYS.sender(chatId)),
    SecureStore.deleteItemAsync(CHAT_KEYS.recv(chatId)),
  ]);
}

/**
 * Ratchet session storage adapter + peer device-bundle cache for mobile.
 * Backs the single BRNR E2EE suite (Double Ratchet, HKDF-SHA256, up to 4-DH
 * X3DH when a one-time prekey is available) from @brnr/crypto onto
 * expo-secure-store.
 */
import type {
  ChatId,
  DeviceKeyBundleV1,
  E2eeDoubleRatchetMessage,
  MessageEnvelope,
  MessageLenBucket,
  ParticipantId,
  PrekeyBundlePublishPayload,
  PrekeyBundleRequestPayload,
  PrekeyBundleResponsePayload,
} from "@brnr/contracts";
import { E2eeSuite, MessageBodyType } from "@brnr/contracts";
import * as SecureStore from "expo-secure-store";
import nacl from "tweetnacl";
import * as naclUtil from "tweetnacl-util";
import {
  E2EE,
  E2EE_ERRORS,
  E2EE_STORAGE_KEYS,
  buildAssociatedData,
  decryptRatchetMessage,
  deserializeState,
  encryptRatchetMessage,
  initializeAsInitiator,
  initializeAsResponderFromHandshake,
  plaintextByteLenBucket,
  serializeState,
  type DoubleRatchetState,
} from "@brnr/crypto";
import { initDeviceIdentity, isValidBundle } from "./index";
import { consumeLocalOtp, takePeerOtp } from "./otp";
import { ensureNaclPrng } from "./prng";

type SessionIndex = Readonly<{
  sessionsByChat: Record<string, ReadonlyArray<string>>;
}>;

type PrekeyBundleIndex = Readonly<{
  bundlesByChat: Record<string, Record<string, DeviceKeyBundleV1>>;
}>;

ensureNaclPrng();

function readHandle(chatId: ChatId, participantId: ParticipantId): string {
  return `${chatId}:${participantId}`;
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

async function readSession(chatId: ChatId, peerParticipantId: ParticipantId): Promise<DoubleRatchetState | null> {
  const key = E2EE_STORAGE_KEYS.session(chatId, peerParticipantId);
  const raw = await SecureStore.getItemAsync(key);
  return deserializeState(raw);
}

async function writeSession(chatId: ChatId, peerParticipantId: ParticipantId, state: DoubleRatchetState): Promise<void> {
  const key = E2EE_STORAGE_KEYS.session(chatId, peerParticipantId);
  await SecureStore.setItemAsync(key, serializeState(state));

  const index = await readJson<SessionIndex>(E2EE_STORAGE_KEYS.prekeyInventory, {
    sessionsByChat: {},
  });
  const existing = new Set(index.sessionsByChat[chatId] ?? []);
  existing.add(peerParticipantId);
  await writeJson(E2EE_STORAGE_KEYS.prekeyInventory, {
    sessionsByChat: {
      ...index.sessionsByChat,
      [chatId]: Array.from(existing),
    },
  } satisfies SessionIndex);
}

async function readPeerBundles(): Promise<PrekeyBundleIndex> {
  return readJson<PrekeyBundleIndex>(E2EE_STORAGE_KEYS.prekeyRotationAt, {
    bundlesByChat: {},
  });
}

export async function writePeerBundle(
  chatId: ChatId,
  peerParticipantId: ParticipantId,
  bundle: DeviceKeyBundleV1,
): Promise<void> {
  const existing = await readPeerBundles();
  const byChat = existing.bundlesByChat[chatId] ?? {};
  await writeJson(E2EE_STORAGE_KEYS.prekeyRotationAt, {
    bundlesByChat: {
      ...existing.bundlesByChat,
      [chatId]: {
        ...byChat,
        [peerParticipantId]: bundle,
      },
    },
  } satisfies PrekeyBundleIndex);
}

export async function readPeerBundle(
  chatId: ChatId,
  peerParticipantId: ParticipantId,
): Promise<DeviceKeyBundleV1 | null> {
  const index = await readPeerBundles();
  return index.bundlesByChat[chatId]?.[peerParticipantId] ?? null;
}

export async function maybeGetPeerBundleForChat(
  chatId: ChatId,
  peerParticipantId: ParticipantId,
): Promise<DeviceKeyBundleV1 | null> {
  return readPeerBundle(chatId, peerParticipantId);
}

function parseMessage(body: string): E2eeDoubleRatchetMessage | null {
  try {
    const parsed = JSON.parse(body) as Partial<E2eeDoubleRatchetMessage>;
    if (parsed.v !== E2EE.VERSION) return null;
    if (parsed.suite !== E2eeSuite.DoubleRatchet) return null;
    if (typeof parsed.sessionId !== "string") return null;
    if (!parsed.header || typeof parsed.header !== "object") return null;
    if (typeof parsed.nonceB64 !== "string") return null;
    if (typeof parsed.ciphertextB64 !== "string") return null;
    if (!parsed.associatedData || typeof parsed.associatedData !== "object") return null;
    return parsed as E2eeDoubleRatchetMessage;
  } catch {
    return null;
  }
}

export function buildPrekeyBundlePublishPayload(
  chatId: ChatId,
  participantId: ParticipantId,
  bundle: DeviceKeyBundleV1,
): PrekeyBundlePublishPayload {
  return {
    v: 1,
    chatId,
    participantId,
    bundle,
  };
}

export function buildPrekeyBundleRequestPayload(
  chatId: ChatId,
  requesterParticipantId: ParticipantId,
  targetParticipantId: ParticipantId,
): PrekeyBundleRequestPayload {
  return {
    v: 1,
    chatId,
    requesterParticipantId,
    targetParticipantId,
  };
}

export async function handlePrekeyBundleResponse(
  payload: PrekeyBundleResponsePayload,
): Promise<void> {
  if (!payload.found || !payload.bundle) return;
  if (!isValidBundle(payload.bundle)) return;
  await writePeerBundle(payload.chatId, payload.targetParticipantId, payload.bundle);
}

export async function hasSession(
  chatId: ChatId,
  peerParticipantId: ParticipantId,
): Promise<boolean> {
  return (await readSession(chatId, peerParticipantId)) !== null;
}

async function getOrCreateInitiatorSession(params: {
  chatId: ChatId;
  peerParticipantId: ParticipantId;
  peerBundle: DeviceKeyBundleV1;
}): Promise<Readonly<{ state: DoubleRatchetState; includesHandshake: boolean }>> {
  const existing = await readSession(params.chatId, params.peerParticipantId);
  if (existing) {
    return { state: existing, includesHandshake: false };
  }

  const identity = await initDeviceIdentity();
  const ephemeralKpRaw = nacl.box.keyPair();
  const ephemeralKp = {
    publicKeyB64: naclUtil.encodeBase64(ephemeralKpRaw.publicKey),
    secretKeyB64: naclUtil.encodeBase64(ephemeralKpRaw.secretKey),
  };

  // 4-DH X3DH upgrade: fold in the peer's one-time prekey when the server
  // had one available at request time. Consumed at most once — see
  // takePeerOtp's doc comment in ./otp.ts. Absent whenever the peer's OTP
  // pool was exhausted, in which case this is exactly the 3-DH handshake.
  const remoteOtp = takePeerOtp(params.peerBundle.deviceId);

  const { state } = initializeAsInitiator({
    localIdentitySkB64: identity.identityBoxSkB64,
    localEphemeral: ephemeralKp,
    remoteIdentityPkB64: params.peerBundle.identityBoxPkB64,
    remoteSignedPrekeyPkB64: params.peerBundle.signedPrekeyBoxPkB64,
    ...(remoteOtp
      ? { remoteOtp: { otpKeyId: remoteOtp.otpKeyId, otpPubKeyB64: remoteOtp.otpPubKeyB64 } }
      : {}),
  });

  await writeSession(params.chatId, params.peerParticipantId, state);
  return { state, includesHandshake: true };
}

export async function encryptOutgoing(params: {
  chatId: ChatId;
  plaintext: string;
  selfParticipantId: ParticipantId;
  peerParticipantId: ParticipantId;
  peerBundle?: DeviceKeyBundleV1;
  clientMessageId?: string;
}): Promise<{
  bodyType: typeof MessageBodyType.E2EE;
  body: string;
  plaintextLenBucket: MessageLenBucket;
}> {
  const peerBundle = params.peerBundle ?? (await readPeerBundle(params.chatId, params.peerParticipantId));
  if (!peerBundle || !isValidBundle(peerBundle)) {
    throw new Error(E2EE_ERRORS.MissingHandshake);
  }

  await writePeerBundle(params.chatId, params.peerParticipantId, peerBundle);
  const session = await getOrCreateInitiatorSession({
    chatId: params.chatId,
    peerParticipantId: params.peerParticipantId,
    peerBundle,
  });

  const ad = buildAssociatedData({
    chatId: params.chatId,
    senderParticipantId: params.selfParticipantId,
    senderHandle: readHandle(params.chatId, params.selfParticipantId),
    clientMessageId: params.clientMessageId,
  });

  const encrypted = encryptRatchetMessage({
    state: session.state,
    plaintext: params.plaintext,
    associatedData: ad,
    includeHandshake: session.includesHandshake
      ? {
          initiatorIdentityBoxPkB64: (await initDeviceIdentity()).identityBoxPkB64,
          initiatorEphemeralPubKeyB64: session.state.dhSelf.publicKeyB64,
          recipientSignedPrekeyBoxPkB64: peerBundle.signedPrekeyBoxPkB64,
        }
      : undefined,
  });

  await writeSession(params.chatId, params.peerParticipantId, encrypted.state);

  return {
    bodyType: MessageBodyType.E2EE,
    body: JSON.stringify(encrypted.message),
    plaintextLenBucket: plaintextByteLenBucket(params.plaintext),
  };
}

export async function tryDecryptIncoming(params: {
  chatId: ChatId;
  ownParticipantId: ParticipantId;
  envelope: MessageEnvelope;
  /**
   * The peer's participantId as known from the server-attested roster
   * (ServerHello / ParticipantJoined) — NOT read from the message body.
   * BRNR chats are strictly 1:1, so this is unambiguous. Using the message's
   * own claimed `associatedData.senderParticipantId` here would make the AD
   * check below tautological (H-5): a forged envelope could claim any
   * sender and the check would trivially "pass" against its own claim. The
   * associated-data binding is only a real check when the expected side is
   * built from something the receiver already trusts independently of the
   * message it's validating.
   */
  expectedPeerParticipantId: ParticipantId | null;
}): Promise<string | null> {
  if (params.envelope.bodyType !== MessageBodyType.E2EE) return null;
  const parsed = parseMessage(params.envelope.body);
  if (!parsed) return null;
  if (parsed.associatedData.chatId !== params.chatId) return null;
  if (!params.expectedPeerParticipantId) return null;

  const peerParticipantId = params.expectedPeerParticipantId;
  let session = await readSession(params.chatId, peerParticipantId);
  if (!session) {
    if (!parsed.handshake) return null;
    const identity = await initDeviceIdentity();
    if (
      parsed.handshake.recipientSignedPrekeyBoxPkB64 !== identity.signedPrekeyBoxPkB64
    ) {
      return null;
    }
    const otpKeyId = parsed.handshake.recipientOtpKeyId;
    const localOtp = otpKeyId ? await consumeLocalOtp(otpKeyId) : null;
    try {
      session = initializeAsResponderFromHandshake({
        localIdentitySkB64: identity.identityBoxSkB64,
        localSignedPrekey: {
          publicKeyB64: identity.signedPrekeyBoxPkB64,
          secretKeyB64: identity.signedPrekeyBoxSkB64,
        },
        handshake: parsed.handshake,
        sessionId: parsed.sessionId,
        ...(localOtp ? { localOtp } : {}),
      });
    } catch {
      // e.g. handshake references an OTP id this device no longer holds
      // (already consumed, expired, or lost) — this message can't be
      // decrypted; never crash the caller over it.
      return null;
    }
  }

  const expectedAd = buildAssociatedData({
    chatId: params.chatId,
    senderParticipantId: peerParticipantId,
    senderHandle: readHandle(params.chatId, peerParticipantId),
    // clientMessageId/messageId are sender-chosen correlation tags, not
    // identity claims — the receiver has no independent way to know them in
    // advance, and reading them from the message is required to derive the
    // matching message key at all (see deriveBoundMessageKey), unlike
    // senderParticipantId/senderHandle above which must never be trusted
    // from the message itself.
    clientMessageId: parsed.associatedData.clientMessageId,
    messageId: parsed.associatedData.messageId,
  });

  try {
    const decrypted = decryptRatchetMessage({
      state: session,
      message: parsed,
      expectedAssociatedData: expectedAd,
    });
    await writeSession(params.chatId, peerParticipantId, decrypted.state);
    return decrypted.plaintext;
  } catch {
    return null;
  }
}

export async function clearChatSecrets(chatId: ChatId): Promise<void> {
  const index = await readJson<SessionIndex>(E2EE_STORAGE_KEYS.prekeyInventory, {
    sessionsByChat: {},
  });
  const peers = index.sessionsByChat[chatId] ?? [];
  await Promise.all(
    peers.map((peerParticipantId) =>
      SecureStore.deleteItemAsync(E2EE_STORAGE_KEYS.session(chatId, peerParticipantId)),
    ),
  );

  const restSessions = { ...index.sessionsByChat };
  delete restSessions[chatId];
  await writeJson(E2EE_STORAGE_KEYS.prekeyInventory, { sessionsByChat: restSessions });

  const bundles = await readPeerBundles();
  const restBundles = { ...bundles.bundlesByChat };
  delete restBundles[chatId];
  await writeJson(E2EE_STORAGE_KEYS.prekeyRotationAt, { bundlesByChat: restBundles });
}

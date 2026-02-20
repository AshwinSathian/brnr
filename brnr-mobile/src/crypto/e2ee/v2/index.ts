import type {
  ChatId,
  DeviceKeyBundleV1,
  E2eeDoubleRatchetMessageV2,
  MessageEnvelope,
  MessageLenBucket,
  ParticipantId,
  PrekeyBundlePublishPayloadV2,
  PrekeyBundleRequestPayloadV2,
  PrekeyBundleResponsePayloadV2,
} from "@brnr/contracts";
import { E2eeSuite, MessageBodyType, getLenBucket } from "@brnr/contracts";
import * as SecureStore from "expo-secure-store";
import nacl from "tweetnacl";
import * as naclUtil from "tweetnacl-util";
import { initDeviceIdentity, getDeviceBundle, isValidBundle } from "../index";
import { ensureNaclPrng } from "../prng";
import { E2EE_V2, E2EE_V2_ERRORS, E2EE_V2_STORAGE_KEYS } from "./constants";
import {
  buildAssociatedData,
  decryptRatchetMessage,
  deserializeState,
  encryptRatchetMessage,
  initializeAsInitiator,
  initializeAsResponderFromHandshake,
  serializeState,
  type DoubleRatchetState,
} from "./doubleRatchet";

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
  const key = E2EE_V2_STORAGE_KEYS.session(chatId, peerParticipantId);
  const raw = await SecureStore.getItemAsync(key);
  return deserializeState(raw);
}

async function writeSession(chatId: ChatId, peerParticipantId: ParticipantId, state: DoubleRatchetState): Promise<void> {
  const key = E2EE_V2_STORAGE_KEYS.session(chatId, peerParticipantId);
  await SecureStore.setItemAsync(key, serializeState(state));

  const index = await readJson<SessionIndex>(E2EE_V2_STORAGE_KEYS.prekeyInventory, {
    sessionsByChat: {},
  });
  const existing = new Set(index.sessionsByChat[chatId] ?? []);
  existing.add(peerParticipantId);
  await writeJson(E2EE_V2_STORAGE_KEYS.prekeyInventory, {
    sessionsByChat: {
      ...index.sessionsByChat,
      [chatId]: Array.from(existing),
    },
  } satisfies SessionIndex);
}

async function readPeerBundles(): Promise<PrekeyBundleIndex> {
  return readJson<PrekeyBundleIndex>(E2EE_V2_STORAGE_KEYS.prekeyRotationAt, {
    bundlesByChat: {},
  });
}

async function writePeerBundle(
  chatId: ChatId,
  peerParticipantId: ParticipantId,
  bundle: DeviceKeyBundleV1,
): Promise<void> {
  const existing = await readPeerBundles();
  const byChat = existing.bundlesByChat[chatId] ?? {};
  await writeJson(E2EE_V2_STORAGE_KEYS.prekeyRotationAt, {
    bundlesByChat: {
      ...existing.bundlesByChat,
      [chatId]: {
        ...byChat,
        [peerParticipantId]: bundle,
      },
    },
  } satisfies PrekeyBundleIndex);
}

async function readPeerBundle(
  chatId: ChatId,
  peerParticipantId: ParticipantId,
): Promise<DeviceKeyBundleV1 | null> {
  const index = await readPeerBundles();
  return index.bundlesByChat[chatId]?.[peerParticipantId] ?? null;
}

function parseV2Message(body: string): E2eeDoubleRatchetMessageV2 | null {
  try {
    const parsed = JSON.parse(body) as Partial<E2eeDoubleRatchetMessageV2>;
    if (parsed.v !== E2EE_V2.VERSION) return null;
    if (parsed.suite !== E2eeSuite.DoubleRatchetV2) return null;
    if (typeof parsed.sessionId !== "string") return null;
    if (!parsed.header || typeof parsed.header !== "object") return null;
    if (typeof parsed.nonceB64 !== "string") return null;
    if (typeof parsed.ciphertextB64 !== "string") return null;
    if (!parsed.associatedData || typeof parsed.associatedData !== "object") return null;
    return parsed as E2eeDoubleRatchetMessageV2;
  } catch {
    return null;
  }
}

export async function getDeviceBundleV2(): Promise<DeviceKeyBundleV1> {
  const base = await getDeviceBundle();
  return {
    ...base,
    capabilities: {
      ...(base.capabilities ?? {}),
      supportsE2EEv2: true,
    },
  };
}

export function supportsE2EEv2(bundle: DeviceKeyBundleV1 | null | undefined): boolean {
  if (!bundle) return false;
  return bundle.capabilities?.supportsE2EEv2 === true;
}

export function buildPrekeyBundlePublishPayload(
  chatId: ChatId,
  participantId: ParticipantId,
  bundle: DeviceKeyBundleV1,
): PrekeyBundlePublishPayloadV2 {
  return {
    v: 2,
    chatId,
    participantId,
    bundle,
  };
}

export function buildPrekeyBundleRequestPayload(
  chatId: ChatId,
  requesterParticipantId: ParticipantId,
  targetParticipantId: ParticipantId,
): PrekeyBundleRequestPayloadV2 {
  return {
    v: 2,
    chatId,
    requesterParticipantId,
    targetParticipantId,
  };
}

export async function handlePrekeyBundleResponse(
  payload: PrekeyBundleResponsePayloadV2,
): Promise<void> {
  if (!payload.found || !payload.bundle) return;
  if (!isValidBundle(payload.bundle)) return;
  await writePeerBundle(payload.chatId, payload.targetParticipantId, payload.bundle);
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

  const { state } = initializeAsInitiator({
    localIdentitySkB64: identity.identityBoxSkB64,
    localEphemeral: ephemeralKp,
    remoteIdentityPkB64: params.peerBundle.identityBoxPkB64,
    remoteSignedPrekeyPkB64: params.peerBundle.signedPrekeyBoxPkB64,
  });

  await writeSession(params.chatId, params.peerParticipantId, state);
  return { state, includesHandshake: true };
}

export async function encryptOutgoingV2(params: {
  chatId: ChatId;
  plaintext: string;
  selfParticipantId: ParticipantId;
  peerParticipantId: ParticipantId;
  peerBundle?: DeviceKeyBundleV1;
  clientMessageId?: string;
}): Promise<{
  bodyType: typeof MessageBodyType.E2EEv2;
  body: string;
  plaintextLenBucket: MessageLenBucket;
}> {
  const peerBundle = params.peerBundle ?? (await readPeerBundle(params.chatId, params.peerParticipantId));
  if (!peerBundle || !isValidBundle(peerBundle)) {
    throw new Error(E2EE_V2_ERRORS.MissingHandshake);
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
    bodyType: MessageBodyType.E2EEv2,
    body: JSON.stringify(encrypted.message),
    plaintextLenBucket: getLenBucket(params.plaintext.length),
  };
}

export async function tryDecryptIncomingV2(params: {
  chatId: ChatId;
  ownParticipantId: ParticipantId;
  envelope: MessageEnvelope;
}): Promise<string | null> {
  if (params.envelope.bodyType !== MessageBodyType.E2EEv2) return null;
  const parsed = parseV2Message(params.envelope.body);
  if (!parsed) return null;
  if (parsed.associatedData.chatId !== params.chatId) return null;

  const peerParticipantId = parsed.associatedData.senderParticipantId;
  let session = await readSession(params.chatId, peerParticipantId);
  if (!session) {
    if (!parsed.handshake) return null;
    const identity = await initDeviceIdentity();
    if (
      parsed.handshake.recipientSignedPrekeyBoxPkB64 !== identity.signedPrekeyBoxPkB64
    ) {
      return null;
    }
    session = initializeAsResponderFromHandshake({
      localIdentitySkB64: identity.identityBoxSkB64,
      localSignedPrekey: {
        publicKeyB64: identity.signedPrekeyBoxPkB64,
        secretKeyB64: identity.signedPrekeyBoxSkB64,
      },
      handshake: parsed.handshake,
      sessionId: parsed.sessionId,
    });
  }

  const expectedAd = buildAssociatedData({
    chatId: params.chatId,
    senderParticipantId: parsed.associatedData.senderParticipantId,
    senderHandle: parsed.associatedData.senderHandle,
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

export async function maybeGetPeerBundleForChat(
  chatId: ChatId,
  peerParticipantId: ParticipantId,
): Promise<DeviceKeyBundleV1 | null> {
  return readPeerBundle(chatId, peerParticipantId);
}

export async function clearChatSecretsV2(chatId: ChatId): Promise<void> {
  const index = await readJson<SessionIndex>(E2EE_V2_STORAGE_KEYS.prekeyInventory, {
    sessionsByChat: {},
  });
  const peers = index.sessionsByChat[chatId] ?? [];
  await Promise.all(
    peers.map((peerParticipantId) =>
      SecureStore.deleteItemAsync(E2EE_V2_STORAGE_KEYS.session(chatId, peerParticipantId)),
    ),
  );

  const restSessions = { ...index.sessionsByChat };
  delete restSessions[chatId];
  await writeJson(E2EE_V2_STORAGE_KEYS.prekeyInventory, { sessionsByChat: restSessions });

  const bundles = await readPeerBundles();
  const restBundles = { ...bundles.bundlesByChat };
  delete restBundles[chatId];
  await writeJson(E2EE_V2_STORAGE_KEYS.prekeyRotationAt, { bundlesByChat: restBundles });
}

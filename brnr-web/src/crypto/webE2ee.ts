/**
 * Web E2EE session management.
 * Uses sessionStorage for key persistence (keys are lost when the tab closes,
 * matching the ephemeral nature of BRNR chats).
 */
import type {
  ChatId,
  DeviceKeyBundleV1,
  MessageEnvelope,
  ParticipantId,
  PrekeyBundlePublishPayloadV2,
  UUID,
} from "@brnr/contracts";
import {
  E2eeDeviceBundleSigPayloadVersion,
  MessageBodyType,
  getLenBucket,
} from "@brnr/contracts";
import nacl from "tweetnacl";
import * as naclUtil from "tweetnacl-util";
import { E2EE_V2_STORAGE_KEYS } from "./constants";
import {
  buildAssociatedData,
  decryptRatchetMessage,
  deserializeState,
  encryptRatchetMessage,
  initializeAsInitiator,
  initializeAsResponderFromHandshake,
  serializeState,
  type DHPair,
  type DoubleRatchetState,
} from "./doubleRatchet";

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

// ── Web key store (sessionStorage) ───────────────────────────────────────────
const SS = {
  get: (key: string): string | null => {
    try { return sessionStorage.getItem(key); } catch { return null; }
  },
  set: (key: string, value: string): void => {
    try { sessionStorage.setItem(key, value); } catch { /* private browsing */ }
  },
};

// ── Device identity ───────────────────────────────────────────────────────────
const IK = {
  deviceId: "brnr.web.deviceId",
  signPk: "brnr.web.identity.signPk",
  signSk: "brnr.web.identity.signSk",
  boxPk: "brnr.web.identity.boxPk",
  boxSk: "brnr.web.identity.boxSk",
  spkPk: "brnr.web.identity.spkPk",
  spkSk: "brnr.web.identity.spkSk",
  spkSig: "brnr.web.identity.spkSig",
  createdAt: "brnr.web.identity.createdAt",
};

export type WebIdentity = {
  deviceId: UUID;
  bundle: DeviceKeyBundleV1;
  boxSkB64: string;
  spkSkB64: string;
};

export function getOrCreateIdentity(): WebIdentity {
  const existing = SS.get(IK.deviceId);
  if (existing) {
    return {
      deviceId: existing,
      bundle: {
        v: 1,
        deviceId: existing,
        identitySignPkB64: SS.get(IK.signPk)!,
        identityBoxPkB64: SS.get(IK.boxPk)!,
        signedPrekeyBoxPkB64: SS.get(IK.spkPk)!,
        signedPrekeySigB64: SS.get(IK.spkSig)!,
        createdAt: SS.get(IK.createdAt)!,
        bundleSigPayloadV: E2eeDeviceBundleSigPayloadVersion.V1_1,
        capabilities: { supportsE2EEv2: true },
      },
      boxSkB64: SS.get(IK.boxSk)!,
      spkSkB64: SS.get(IK.spkSk)!,
    };
  }

  const deviceId = crypto.randomUUID();
  const signKp = nacl.sign.keyPair();
  const boxKp = nacl.box.keyPair();
  const spkKp = nacl.box.keyPair();
  const createdAt = new Date().toISOString();
  const spkSig = b64(nacl.sign(spkKp.publicKey, signKp.secretKey));

  SS.set(IK.deviceId, deviceId);
  SS.set(IK.signPk, b64(signKp.publicKey));
  SS.set(IK.signSk, b64(signKp.secretKey));
  SS.set(IK.boxPk, b64(boxKp.publicKey));
  SS.set(IK.boxSk, b64(boxKp.secretKey));
  SS.set(IK.spkPk, b64(spkKp.publicKey));
  SS.set(IK.spkSk, b64(spkKp.secretKey));
  SS.set(IK.spkSig, spkSig);
  SS.set(IK.createdAt, createdAt);

  return {
    deviceId,
    bundle: {
      v: 1,
      deviceId,
      identitySignPkB64: b64(signKp.publicKey),
      identityBoxPkB64: b64(boxKp.publicKey),
      signedPrekeyBoxPkB64: b64(spkKp.publicKey),
      signedPrekeySigB64: spkSig,
      createdAt,
      bundleSigPayloadV: E2eeDeviceBundleSigPayloadVersion.V1_1,
      capabilities: { supportsE2EEv2: true },
    },
    boxSkB64: b64(boxKp.secretKey),
    spkSkB64: b64(spkKp.secretKey),
  };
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
  const raw = SS.get(E2EE_V2_STORAGE_KEYS.session(chatId, peerId));
  if (!raw) return null;
  return deserializeState(raw);
}

function saveState(chatId: ChatId, peerId: string, state: DoubleRatchetState): void {
  SS.set(E2EE_V2_STORAGE_KEYS.session(chatId, peerId), serializeState(state));
}

// ── Prekey publish ────────────────────────────────────────────────────────────
export function buildPrekeyPublishPayload(
  chatId: ChatId,
): PrekeyBundlePublishPayloadV2 {
  if (!_identity || !_participantId) throw new Error("E2EE not initialized");
  return { v: 2, chatId, participantId: _participantId, bundle: _identity.bundle };
}

// ── Encrypt outgoing ──────────────────────────────────────────────────────────
export type EncryptResult = {
  bodyType: typeof MessageBodyType.E2EEv2;
  body: string;
  plaintextLenBucket: ReturnType<typeof getLenBucket>;
};

export function tryEncryptOutgoing(
  chatId: ChatId,
  plaintext: string,
  peerBundle: DeviceKeyBundleV1 | null,
  clientMessageId?: UUID,
): EncryptResult | null {
  if (!peerBundle || !_identity || !_participantId) return null;

  const peerId = peerBundle.deviceId;
  let state = loadState(chatId, peerId);
  let handshakeToInclude;

  if (!state) {
    const ephemeralKp = nacl.box.keyPair();
    const ephemeral: DHPair = {
      publicKeyB64: b64(ephemeralKp.publicKey),
      secretKeyB64: b64(ephemeralKp.secretKey),
    };
    const init = initializeAsInitiator({
      localIdentitySkB64: _identity.boxSkB64,
      localEphemeral: ephemeral,
      remoteIdentityPkB64: peerBundle.identityBoxPkB64,
      remoteSignedPrekeyPkB64: peerBundle.signedPrekeyBoxPkB64,
    });
    state = init.state;
    handshakeToInclude = init.handshake;
  }

  const ad = buildAssociatedData({
    chatId,
    senderParticipantId: _participantId,
    senderHandle: "web",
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
      bodyType: MessageBodyType.E2EEv2,
      body: JSON.stringify(result.message),
      plaintextLenBucket: getLenBucket(plaintext.length),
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
): string | null {
  if (envelope.bodyType === MessageBodyType.Plaintext) return envelope.body;
  if (envelope.bodyType !== MessageBodyType.E2EEv2) return null;

  // Parse the E2EE message
  let message;
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    message = JSON.parse(envelope.body) as any;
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
      state = initializeAsResponderFromHandshake({
        localIdentitySkB64: identity.boxSkB64,
        localSignedPrekey: spkPair,
        handshake: message.handshake,
        sessionId: message.sessionId,
      });
    } catch {
      return null;
    }
  }

  if (!state) return null;

  const ad = buildAssociatedData({
    chatId,
    senderParticipantId: message.associatedData?.senderParticipantId ?? peerId,
    senderHandle: message.associatedData?.senderHandle ?? "web",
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

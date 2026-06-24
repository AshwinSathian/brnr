import type { ChatTtlOption } from "../limits";
import type { ChatId } from "../chat-id";

export type UUID = string;
export type ISODate = string;
export type ParticipantId = string;

export const PARTICIPANT_ID_REGEX = /^[A-Za-z0-9_-]{16,64}$/;

export const MESSAGE_LEN_BUCKET_UPPER_BOUNDS = [
  32,
  64,
  128,
  256,
  512,
  1024,
  2048,
  4096,
  8192,
] as const;

export type MessageLenBucket =
  (typeof MESSAGE_LEN_BUCKET_UPPER_BOUNDS)[number];

export function getLenBucket(len: number): MessageLenBucket {
  const normalized = Number.isFinite(len) ? Math.max(0, Math.floor(len)) : 0;
  for (const upperBound of MESSAGE_LEN_BUCKET_UPPER_BOUNDS) {
    if (normalized <= upperBound) return upperBound;
  }
  return MESSAGE_LEN_BUCKET_UPPER_BOUNDS[
    MESSAGE_LEN_BUCKET_UPPER_BOUNDS.length - 1
  ];
}

export const MessageBodyType = {
  Plaintext: "plaintext",
  E2EEv2: "e2ee_v2",
} as const;

export type MessageBodyType =
  (typeof MessageBodyType)[keyof typeof MessageBodyType];

export const DELETE_TOKEN_HASH_ALGO = "sha256" as const;
export const DELETE_CAPABILITY_V1 = "delete_cap_v1" as const;
export const DELETE_TOKEN_HASH_FIELD = "deleteTokenHash" as const;
export const DELETE_TOKEN_FIELD = "deleteToken" as const;
export const DELETE_TOKEN_SHA256_HEX_LEN = 64 as const;
export const DELETE_TOKEN_MIN_LEN = 16 as const;
export const DELETE_TOKEN_MAX_LEN = 256 as const;

export const DeleteCapabilityErrorCode = {
  Missing: "DELETE_CAPABILITY_MISSING",
  Invalid: "DELETE_CAPABILITY_INVALID",
} as const;

export type DeleteCapabilityErrorCode =
  (typeof DeleteCapabilityErrorCode)[keyof typeof DeleteCapabilityErrorCode];

export type MessageEnvelope = Readonly<{
  messageId: UUID;
  chatId: ChatId;
  senderDeviceId: UUID;
  createdAt: ISODate;
  ttlSec: number;
  bodyType: MessageBodyType;
  body: string;
  plaintextLen?: number;
  plaintextLenBucket?: MessageLenBucket;

  /**
   * Optional correlation id provided by the sender.
   *
   * - Used only for client-side reconciliation (pending -> sent).
   * - Must not be persisted server-side.
   */
  clientMessageId?: UUID;

  /** When true: recipient must emit chat:message_burn immediately after rendering. */
  burnAfterReading?: boolean;
}>;

export const E2eeSuite = {
  DoubleRatchetV2: "double_ratchet_v2",
} as const;

export type E2eeSuite = (typeof E2eeSuite)[keyof typeof E2eeSuite];

export const E2eeDeviceBundleSigPayloadVersion = {
  LegacyV1: "device_bundle_v1",
  V1_1: "device_bundle_v1_1",
} as const;

export type E2eeDeviceBundleSigPayloadVersion =
  (typeof E2eeDeviceBundleSigPayloadVersion)[keyof typeof E2eeDeviceBundleSigPayloadVersion];

export const E2eeCapabilityFlags = {
  SupportsE2EEv2: "supportsE2EEv2",
} as const;

export type DeviceBundleCapabilities = Readonly<{
  supportsE2EEv2?: boolean;
}>;

type DeviceKeyBundleCore = Readonly<{
  v: 1;
  deviceId: UUID;
  identitySignPkB64: string;
  identityBoxPkB64: string;
  signedPrekeyBoxPkB64: string;
  signedPrekeySigB64: string;
  createdAt: ISODate;
  capabilities?: DeviceBundleCapabilities;
}>;

export type DeviceKeyBundleV1Legacy = DeviceKeyBundleCore &
  Readonly<{
    bundleSigPayloadV?: typeof E2eeDeviceBundleSigPayloadVersion.LegacyV1;
  }>;

export type DeviceKeyBundleV1_1 = DeviceKeyBundleCore &
  Readonly<{
    bundleSigPayloadV: typeof E2eeDeviceBundleSigPayloadVersion.V1_1;
  }>;

export type DeviceKeyBundleV1 = DeviceKeyBundleV1Legacy | DeviceKeyBundleV1_1;

export const E2eeProtocolVersion = {
  V2: "e2ee_v2",
} as const;

export type E2eeProtocolVersion =
  (typeof E2eeProtocolVersion)[keyof typeof E2eeProtocolVersion];

export type E2eeDoubleRatchetHeaderV2 = Readonly<{
  dhPubKeyB64: string;
  previousChainLength: number;
  messageNumber: number;
}>;

export type E2eeAssociatedDataV2 = Readonly<{
  chatId: ChatId;
  protocolVersion: typeof E2eeProtocolVersion.V2;
  senderParticipantId: ParticipantId;
  senderHandle: string;
  clientMessageId?: UUID;
  messageId?: UUID;
}>;

export type E2eeHandshakeInitV2 = Readonly<{
  initiatorIdentityBoxPkB64: string;
  initiatorEphemeralPubKeyB64: string;
  recipientSignedPrekeyBoxPkB64: string;
}>;

export type E2eeDoubleRatchetMessageV2 = Readonly<{
  v: 2;
  suite: typeof E2eeSuite.DoubleRatchetV2;
  sessionId: string;
  header: E2eeDoubleRatchetHeaderV2;
  nonceB64: string;
  ciphertextB64: string;
  associatedData: E2eeAssociatedDataV2;
  handshake?: E2eeHandshakeInitV2;
}>;

export type DeleteEnvelope = Readonly<{
  messageId: UUID;
  chatId: ChatId;
  requesterDeviceId: UUID;
  deletedAt: ISODate;
}>;

export type ClientHelloPayload = Readonly<{
  accessToken: string;
  deviceId: UUID;
  chatId: ChatId;
  participantId: ParticipantId;
  since?: ISODate;
  e2eeDeviceBundle?: DeviceKeyBundleV1;
  /** Set by the chat creator on first join. Ignored for subsequent joins. */
  chatTtl?: ChatTtlOption;
}>;

export type SyncPayload = Readonly<{
  messages: MessageEnvelope[];
  tombstones: DeleteEnvelope[];
}>;

export type ChatParticipantPayload = Readonly<{
  participantId: ParticipantId;
  joinedAt: number;
  lastSeenAt?: number;
  e2eeBundleAvailable?: boolean;
}>;

/**
 * ServerHello reflects the *actual* payload emitted by brnr-api ChatGateway.
 */
export type ServerHelloPayload = Readonly<{
  ok: true;
  self: ChatParticipantPayload;
  roster: ChatParticipantPayload[];
  sync: SyncPayload;
}>;

export type ParticipantJoinedPayload = Readonly<{
  chatId: ChatId;
  participant: ChatParticipantPayload;
}>;

/**
 * Error codes used for WS events.
 *
 * Keep this union aligned with brnr-api/src/chat/chat.gateway.ts
 * and brnr-mobile error handling.
 */
export type ChatErrorCode =
  | "BAD_PAYLOAD"
  | "UNAUTHENTICATED"
  | "DEVICE_NOT_REGISTERED"
  | "RATE_LIMITED"
  | "CHAT_WIPED"
  | "CHAT_FULL"
  | "BAD_CHAT_CONTEXT"
  | "NONCE_REUSED"
  | DeleteCapabilityErrorCode
  | "FORBIDDEN"
  | "INTERNAL";

export type ErrorPayload = Readonly<{
  code: ChatErrorCode;
  /**
   * Optional, human readable hint for UI.
   * Must not contain sensitive content.
   */
  message?: string;
}>;

export type SendMessagePayload = Readonly<{
  chatId: ChatId;
  clientMessageId?: UUID;
  createdAt: ISODate;
  deleteTokenHash?: string;
  plaintextLen?: number;
  plaintextLenBucket?: MessageLenBucket;
  bodyType?: MessageBodyType;
  body: string;
  burnAfterReading?: boolean;
}>;

export type SendMessageAck = Readonly<{
  ok: true;
  messageId: UUID;
  createdAt: ISODate;
  ttlSec: number;
}>;

export type DeleteMessagePayload = Readonly<{
  chatId: ChatId;
  messageId: UUID;
  deleteToken?: string;
}>;

export type DeleteMessageAck = Readonly<{
  ok: true;
}>;

export type PrekeyBundlePublishPayloadV2 = Readonly<{
  v: 2;
  chatId: ChatId;
  participantId: ParticipantId;
  bundle: DeviceKeyBundleV1;
}>;

export type PrekeyBundleRequestPayloadV2 = Readonly<{
  v: 2;
  chatId: ChatId;
  requesterParticipantId: ParticipantId;
  targetParticipantId: ParticipantId;
}>;

export type PrekeyBundleResponsePayloadV2 = Readonly<{
  v: 2;
  chatId: ChatId;
  requesterParticipantId: ParticipantId;
  targetParticipantId: ParticipantId;
  found: boolean;
  bundle?: DeviceKeyBundleV1;
}>;

export type TypingPayload = Readonly<{
  chatId: ChatId;
  participantId: ParticipantId;
}>;

/** Sent by client when it renders a message; relayed to peers, never persisted. */
export type MessageSeenPayloadV1 = Readonly<{
  chatId: ChatId;
  messageId: UUID;
  seenAt: ISODate;
}>;

/** Sent by the receiving client immediately after rendering a burnAfterReading message. */
export type MessageBurnPayload = Readonly<{
  chatId: ChatId;
  messageId: UUID;
}>;

export type PanicWipePayload = Readonly<{
  chatId: ChatId;
  /** One-time nonce to prevent replay attacks. */
  nonce?: string;
}>;

export type ReportConcernPayload = Readonly<{
  chatId: ChatId;
  category: 'SPAM' | 'THREATENING' | 'INAPPROPRIATE' | 'OTHER';
}>;

export type ReportAckPayload = Readonly<{
  ok: true;
}>;

// ── Emoji Reactions (E2EE-tunnelled) ─────────────────────────────────────────

export const BRNR_REACTION_SENTINEL = '_brnrReaction';

export type BrnrReactionPayload = {
  _brnrReaction: {
    emoji: '🔥' | '❤️' | '😂' | '💀' | '👁️';
    targetMessageId: string;
  };
};

export function parseBrnrReactionBody(plaintext: string): BrnrReactionPayload | null {
  if (!plaintext.includes(BRNR_REACTION_SENTINEL)) return null;
  try {
    const parsed = JSON.parse(plaintext) as unknown;
    if (
      parsed !== null &&
      typeof parsed === 'object' &&
      BRNR_REACTION_SENTINEL in parsed
    ) {
      return parsed as BrnrReactionPayload;
    }
  } catch {
    // not a reaction body
  }
  return null;
}

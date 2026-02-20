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
  E2EEv1: "e2ee_v1",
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
}>;

export const E2eeSuite = {
  SenderKeyV1: "sender_key_v1",
} as const;

export type E2eeSuite = (typeof E2eeSuite)[keyof typeof E2eeSuite];

export const E2eeDeviceBundleSigPayloadVersion = {
  LegacyV1: "device_bundle_v1",
  V1_1: "device_bundle_v1_1",
} as const;

export type E2eeDeviceBundleSigPayloadVersion =
  (typeof E2eeDeviceBundleSigPayloadVersion)[keyof typeof E2eeDeviceBundleSigPayloadVersion];

type DeviceKeyBundleCore = Readonly<{
  v: 1;
  deviceId: UUID;
  identitySignPkB64: string;
  identityBoxPkB64: string;
  signedPrekeyBoxPkB64: string;
  signedPrekeySigB64: string;
  createdAt: ISODate;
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

export type E2eeSenderKeyMessageV1 = Readonly<{
  v: 1;
  suite: typeof E2eeSuite.SenderKeyV1;
  chatEpoch: number;
  senderDeviceId: UUID;
  senderKeyId: string;
  counter: number;
  nonceB64: string;
  ciphertextB64: string;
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
  | "BAD_CHAT_CONTEXT"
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

export type KeyShareRequestPayloadV1 = Readonly<{
  v: 1;
  chatId: ChatId;
  requesterParticipantId: ParticipantId;
  neededChatEpoch: number;
  neededSenderDeviceId: UUID;
  neededSenderKeyId: string;
  requesterBundle?: DeviceKeyBundleV1;
}>;

export type WrappedSenderKeyV1 = Readonly<{
  chatEpoch: number;
  senderDeviceId: UUID;
  senderKeyId: string;
  nonceB64: string;
  ciphertextB64: string;
}>;

export type KeySharePayloadV1 = Readonly<{
  v: 1;
  chatId: ChatId;
  fromParticipantId: ParticipantId;
  toParticipantId: ParticipantId;
  senderIdentityBoxPkB64: string;
  recipientSignedPrekeyBoxPkB64: string;
  createdAt: ISODate;
  items: WrappedSenderKeyV1[];
}>;

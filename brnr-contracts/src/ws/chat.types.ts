import type { DeviceBundleV2 } from "@brnr/e2ee";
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
  E2EE: "e2ee",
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

/**
 * BRNR has exactly one E2EE suite: Double Ratchet with X3DH-style bootstrap
 * (up to 4-DH when a one-time prekey is available, 3-DH otherwise) and an
 * RFC 5869 HKDF-SHA256 KDF. There is no negotiated/legacy variant — every
 * client in the system is expected to speak this suite. See `@brnr/crypto`
 * for the shared implementation.
 */
export const E2eeSuite = {
  DoubleRatchet: "double_ratchet",
} as const;

export type E2eeSuite = (typeof E2eeSuite)[keyof typeof E2eeSuite];

/** Canonical signed-payload shape for a device key bundle's `signedPrekeySigB64`. */
export const DEVICE_BUNDLE_SIG_PAYLOAD_TAG = "device_bundle_v1" as const;

export type DeviceKeyBundleV1 = Readonly<{
  v: 1;
  deviceId: UUID;
  identitySignPkB64: string;
  identityBoxPkB64: string;
  signedPrekeyBoxPkB64: string;
  signedPrekeySigB64: string;
  createdAt: ISODate;
  bundleSigPayloadV: typeof DEVICE_BUNDLE_SIG_PAYLOAD_TAG;
}>;

export type E2eeDoubleRatchetHeader = Readonly<{
  dhPubKeyB64: string;
  previousChainLength: number;
  messageNumber: number;
}>;

export type E2eeAssociatedData = Readonly<{
  chatId: ChatId;
  suite: typeof E2eeSuite.DoubleRatchet;
  senderParticipantId: ParticipantId;
  senderHandle: string;
  clientMessageId?: UUID;
  messageId?: UUID;
}>;

export type E2eeHandshakeInit = Readonly<{
  initiatorIdentityBoxPkB64: string;
  initiatorEphemeralPubKeyB64: string;
  recipientSignedPrekeyBoxPkB64: string;
  /**
   * Identifies the one-time prekey the initiator folded into a 4-DH X3DH
   * handshake (dh4 = EK_A × OTP_B), if the server had one available for the
   * recipient at request time. Absent whenever the recipient's OTP pool was
   * exhausted, in which case the handshake is exactly the 3-DH flow — this
   * field's absence is what triggers that fallback on both sides, not a
   * separate flag.
   */
  recipientOtpKeyId?: string;
}>;

export type E2eeDoubleRatchetMessage = Readonly<{
  v: 1;
  suite: typeof E2eeSuite.DoubleRatchet;
  sessionId: string;
  header: E2eeDoubleRatchetHeader;
  nonceB64: string;
  ciphertextB64: string;
  associatedData: E2eeAssociatedData;
  handshake?: E2eeHandshakeInit;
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
  e2eeDeviceBundle?: DeviceKeyBundleV1 | PublishedDeviceBundle;
  /** E2EE protocol spoken by this client; must be E2EE_PROTOCOL. */
  e2eeProtocol?: typeof E2EE_PROTOCOL;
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
  /** Chat-scoped, user-supplied display label. No crypto role, no cross-chat linkage. */
  nickname?: string;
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
  | "CHAT_FROZEN"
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

export type PrekeyBundlePublishPayload = Readonly<{
  v: 1;
  chatId: ChatId;
  participantId: ParticipantId;
  bundle: DeviceKeyBundleV1;
}>;

export type PrekeyBundleRequestPayload = Readonly<{
  v: 1;
  chatId: ChatId;
  requesterParticipantId: ParticipantId;
  targetParticipantId: ParticipantId;
}>;

/**
 * `remainingOtpCount` is always present (0 when the pool is exhausted or the
 * responder hasn't published one-time prekeys at all) so callers can
 * distinguish "no OTP included" from "pool empty" for observability without
 * an extra round trip.
 */
export type PrekeyBundleResponsePayload = Readonly<{
  v: 1;
  chatId: ChatId;
  requesterParticipantId: ParticipantId;
  targetParticipantId: ParticipantId;
  found: boolean;
  bundle?: DeviceKeyBundleV1;
  /** One-time prekey public key (base64), present only when the pool had one available. */
  otpPubKeyB64?: string;
  /** Identifier for the consumed one-time prekey, required to look it up when the OTP is used. */
  otpKeyId?: string;
  /** Target's remaining one-time-prekey pool size after this response (0 if none/exhausted). */
  remainingOtpCount: number;
}>;

/**
 * Batch upload of one-time X25519 prekeys for one-time-prekey-backed 4-DH
 * X3DH. Bounded batch size guards against a client dumping an unbounded pool
 * onto the server in one message; see ONE_TIME_PREKEYS_PUBLISH_MIN/MAX_COUNT.
 */
export const ONE_TIME_PREKEYS_PUBLISH_MIN_COUNT = 1;
export const ONE_TIME_PREKEYS_PUBLISH_MAX_COUNT = 50;

export type OneTimePrekeysPublishPayload = Readonly<{
  v: 1;
  chatId: ChatId;
  participantId: ParticipantId;
  otpPubKeysB64: ReadonlyArray<string>;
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

/**
 * Sets (or clears, with an empty string) the caller's own nickname for one
 * chat. Chat-scoped and ephemeral — never persisted beyond the chat's own
 * TTL, never linked across chats, and plays no role in the E2EE associated-
 * data binding (see senderHandle in @brnr/crypto's buildAssociatedData).
 */
export type SetNicknamePayload = Readonly<{
  chatId: ChatId;
  participantId: ParticipantId;
  nickname: string;
}>;

/** Broadcast to the whole room (including the setter) whenever a participant's nickname changes. */
export type NicknameUpdatedPayload = Readonly<{
  chatId: ChatId;
  participantId: ParticipantId;
  nickname: string;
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

// ── E2EE protocol v2 (@brnr/e2ee, plan §8.7) ─────────────────────────────────

/** Sent in ClientHello. The server refuses a hello without it (single cutover). */
export const E2EE_PROTOCOL = 2 as const;

/** A device bundle as published: signed fields only, never an OTP. */
export type PublishedDeviceBundle = Omit<DeviceBundleV2, "otp">;

export type PrekeyBundlePublishPayloadV2 = Readonly<{
  v: 2;
  chatId: ChatId;
  participantId: ParticipantId;
  bundle: PublishedDeviceBundle;
}>;

/**
 * `bundle.otp` is the one-time prekey the server popped for this response, if
 * the pool had one; it is not signed (SPEC §5.4). `remainingOtpCount` is the
 * pool size after the pop.
 */
export type PrekeyBundleResponsePayloadV2 = Readonly<{
  v: 2;
  chatId: ChatId;
  requesterParticipantId: ParticipantId;
  targetParticipantId: ParticipantId;
  found: boolean;
  bundle?: DeviceBundleV2;
  remainingOtpCount: number;
}>;

export type OneTimePrekeyPublic = Readonly<{ otpId: number; pk: string }>;

export type OneTimePrekeysPublishPayloadV2 = Readonly<{
  v: 2;
  chatId: ChatId;
  participantId: ParticipantId;
  otps: ReadonlyArray<OneTimePrekeyPublic>;
}>;

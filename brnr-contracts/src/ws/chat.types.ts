import type { DeviceBundleV2 } from "brnr-e2ee";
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

/** A stored message as the server relays it. Timestamps are the server's (P-A6). */
export type MessageEnvelope = Readonly<{
  messageId: UUID;
  chatId: ChatId;
  senderDeviceId: UUID;
  /** Server receive time. */
  createdAt: ISODate;
  /** min(createdAt + chat timer, chatEndsAt) (D6). */
  expiresAt: ISODate;
  bodyType: MessageBodyType;
  body: string;
  plaintextLenBucket?: MessageLenBucket;
  /** The sender's random correlation id, so a resync can match an unacked send. */
  clientMessageId?: UUID;
  /** View once: the recipient's client deletes it after showing it (D13). */
  burnAfterReading?: boolean;
}>;

export type DeleteEnvelope = Readonly<{
  messageId: UUID;
  chatId: ChatId;
  requesterDeviceId: UUID;
  deletedAt: ISODate;
}>;

/** "claim" takes a free seat (JoinPage tap); "rejoin" only ever uses this browser's own seat (P-B5). */
export type HelloIntent = "claim" | "rejoin";

/**
 * The participant and device are the chat-scoped identity in `e2eeDeviceBundle`
 * (participantId = bundle.deviceId, D3). The seat secret is this browser's proof of its
 * seat (D1); the server stores only its SHA-256.
 */
export type ClientHelloPayload = Readonly<{
  accessToken: string;
  chatId: ChatId;
  intent: HelloIntent;
  /** 32 random bytes, base64url. */
  seatSecret: string;
  e2eeDeviceBundle: PublishedDeviceBundle;
  /** E2EE protocol spoken by this client; the server refuses any other value. */
  e2eeProtocol: typeof E2EE_PROTOCOL;
}>;

export type SyncPayload = Readonly<{
  /** Every live message id: anything not listed was deleted, burned or expired. */
  ids: UUID[];
  /** The newest 200 live messages, oldest first. */
  messages: MessageEnvelope[];
  /** Epoch ms, for the client's clock skew. */
  serverNow: number;
}>;

export type SeatState = "active" | "left";

export type ChatParticipantPayload = Readonly<{
  participantId: ParticipantId;
  state: SeatState;
  online: boolean;
  /** Chat-scoped, user-supplied display label. No crypto role, no cross-chat linkage. */
  nickname?: string;
}>;

export type ChatEndReason = "left" | "absent" | "wiped" | "frozen" | "expired";

export type HelloOk = Readonly<{
  ok: true;
  self: ChatParticipantPayload;
  roster: ChatParticipantPayload[];
  sync: SyncPayload;
  chatTtl: ChatTtlOption;
  /** Epoch ms. The chat ends then, whatever happens (D6). */
  chatEndsAt: number;
  /** One-time prekeys the server still holds for this seat, so the client can top up (COR-6). */
  otpCount: number;
}>;

export type HelloErrorCode =
  | "UNAUTHENTICATED"
  | "CLIENT_OUTDATED"
  | "DEVICE_NOT_REGISTERED"
  | "BAD_PAYLOAD"
  | "RATE_LIMITED"
  | "CHAT_NOT_FOUND"
  | "CHAT_ENDED"
  | "CHAT_FULL"
  | "NOT_SEATED"
  | "SEAT_MISMATCH"
  | "INTERNAL";

export type HelloRefusal = Readonly<{
  ok: false;
  code: HelloErrorCode;
  /** With CHAT_ENDED. */
  reason?: ChatEndReason;
  /** With CHAT_ENDED: the participant who wiped, blocked or left, if any. */
  by?: ParticipantId;
}>;

export type ClientHelloAck = HelloOk | HelloRefusal;

export type ParticipantJoinedPayload = Readonly<{
  chatId: ChatId;
  participant: ChatParticipantPayload;
}>;

export type PresencePayload = Readonly<{
  participantId: ParticipantId;
  online: boolean;
}>;

export type ParticipantLeftPayload = Readonly<{
  participantId: ParticipantId;
}>;

export type ChatEndedPayload = Readonly<{
  reason: ChatEndReason;
  by?: ParticipantId;
}>;

/**
 * Error codes used for WS events.
 *
 * Keep this union aligned with brnr-api/src/chat/chat.gateway.ts.
 */
export type ChatErrorCode =
  | HelloErrorCode
  | "NOT_READY"
  | "BAD_CHAT_CONTEXT"
  | DeleteCapabilityErrorCode
  | "FORBIDDEN"
  /** Send: the chat holds CHAT_MAX_MESSAGES already; deletes or expiry make room (ZCOR-5). */
  | "CHAT_STORAGE_FULL"
  /** Send: the server is near its memory limit; existing messages are kept (ZSEC-1). */
  | "BUSY";

export type ErrorPayload = Readonly<{
  code: ChatErrorCode;
  /**
   * Optional, human readable hint for UI.
   * Must not contain sensitive content.
   */
  message?: string;
}>;

/** The standard negative ack for every acked event. */
export type AckError = Readonly<{ ok: false; code: ChatErrorCode }>;

export type SendMessagePayload = Readonly<{
  chatId: ChatId;
  clientMessageId?: UUID;
  deleteTokenHash?: string;
  plaintextLenBucket?: MessageLenBucket;
  bodyType?: MessageBodyType;
  body: string;
  burnAfterReading?: boolean;
}>;

export type SendMessageAck =
  | Readonly<{
      ok: true;
      messageId: UUID;
      createdAt: ISODate;
      expiresAt: ISODate;
      serverNow: number;
    }>
  | AckError;

export type DeleteMessagePayload = Readonly<{
  chatId: ChatId;
  messageId: UUID;
  deleteToken?: string;
}>;

export type DeleteMessageAck = Readonly<{
  ok: true;
}>;

export type PrekeyBundleRequestPayload = Readonly<{
  v: 1;
  chatId: ChatId;
  requesterParticipantId: ParticipantId;
  targetParticipantId: ParticipantId;
  /**
   * Server to client only: the target's OTP pool size. Relayed when the pool runs low, so
   * the target tops it up (COR-6).
   */
  remainingOtpCount?: number;
}>;

/**
 * Bounds on one OneTimePrekeysPublishPayloadV2 batch, so a client cannot dump
 * an unbounded pool onto the server in one message.
 */
export const ONE_TIME_PREKEYS_PUBLISH_MIN_COUNT = 1;
export const ONE_TIME_PREKEYS_PUBLISH_MAX_COUNT = 50;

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
}>;

export type LeavePayload = Readonly<{
  chatId: ChatId;
}>;

/**
 * Sets (or clears, with an empty string) the caller's own nickname for one
 * chat. Chat-scoped and ephemeral — never persisted beyond the chat's own
 * TTL, never linked across chats, and plays no role in E2EE.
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

// ── E2EE protocol v2 (brnr-e2ee, plan §8.7) ─────────────────────────────────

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

import type { Bundle } from "brnr-e2ee";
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
 * The participant is the chat-scoped device in `e2eeDevice` (participantId = deviceId, D3),
 * and the seat binds its box key. The seat secret is this browser's proof of its seat (D1);
 * the server stores only its SHA-256.
 */
export type ClientHelloPayload = Readonly<{
  chatId: ChatId;
  intent: HelloIntent;
  /** 32 random bytes, base64url. */
  seatSecret: string;
  e2eeDevice: E2eeDevice;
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

/** `limit`: the chat used up its invocation budget (cf-backend plan, Costs decision). */
export type ChatEndReason = "left" | "absent" | "wiped" | "frozen" | "expired" | "limit";

export type HelloOk = Readonly<{
  ok: true;
  self: ChatParticipantPayload;
  roster: ChatParticipantPayload[];
  sync: SyncPayload;
  chatTtl: ChatTtlOption;
  /** Epoch ms. The chat ends then, whatever happens (D6). */
  chatEndsAt: number;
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
 * Keep this union aligned with what brnr-worker/src/room.ts sends.
 */
export type ChatErrorCode =
  | HelloErrorCode
  | "NOT_READY"
  | "BAD_CHAT_CONTEXT"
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
}>;

export type DeleteMessageAck = Readonly<{
  ok: true;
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

/** The only reactions there are. A peer's body is checked against this list before it is shown. */
export const REACTION_EMOJIS = ['🔥', '❤️', '😂', '💀', '👁️'] as const;
export type ReactionEmoji = (typeof REACTION_EMOJIS)[number];

/** Server message ids are UUIDs; anything much longer is not a message id. */
const MAX_REACTION_TARGET_LEN = 64;

export type BrnrReactionPayload = {
  _brnrReaction: {
    emoji: ReactionEmoji;
    targetMessageId: string;
  };
};

/**
 * A peer's reaction body, or null. Everything in it comes from the other person, so the emoji
 * must be one of REACTION_EMOJIS and the target a short string: an object here once crashed
 * the chat when React rendered it (C2).
 */
export function parseBrnrReactionBody(plaintext: string): BrnrReactionPayload | null {
  if (!plaintext.includes(BRNR_REACTION_SENTINEL)) return null;
  try {
    const r = (JSON.parse(plaintext) as { _brnrReaction?: { emoji?: unknown; targetMessageId?: unknown } } | null)?._brnrReaction;
    const { emoji, targetMessageId } = r ?? {};
    if (
      (REACTION_EMOJIS as readonly unknown[]).includes(emoji) &&
      typeof targetMessageId === 'string' &&
      targetMessageId.length > 0 &&
      targetMessageId.length <= MAX_REACTION_TARGET_LEN
    ) {
      return { _brnrReaction: { emoji: emoji as ReactionEmoji, targetMessageId } };
    }
  } catch {
    // not a reaction body
  }
  return null;
}

// ── E2EE protocol 3 (brnr-e2ee 2.0) ─────────────────────────────────────────

/** Sent in ClientHello. The server refuses any other value with CLIENT_OUTDATED (single cutover). */
export const E2EE_PROTOCOL = 3 as const;

/** The chat-scoped device's public half: its id (the participantId) and the box key the seat binds. */
export type E2eeDevice = Readonly<{ deviceId: ParticipantId; boxPk: string }>;

/**
 * The creator's bundle (SPEC §5.2). Only the creator's seat may publish; the first publish wins
 * until the chat ends, and an identical republish is acked ok. Acked with OkAck.
 */
export type PrekeyBundlePublishPayload = Readonly<{
  v: 3;
  chatId: ChatId;
  participantId: ParticipantId;
  bundle: Bundle;
}>;

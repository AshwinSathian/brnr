import type {
  AckError,
  ChatEndedPayload,
  ClientHelloAck,
  ClientHelloPayload,
  DeleteEnvelope,
  DeleteMessagePayload,
  ErrorPayload,
  LeavePayload,
  MessageBurnPayload,
  MessageEnvelope,
  MessageSeenPayloadV1,
  NicknameUpdatedPayload,
  OneTimePrekeysPublishPayloadV2,
  PanicWipePayload,
  ParticipantJoinedPayload,
  ParticipantLeftPayload,
  PrekeyBundlePublishPayloadV2,
  PrekeyBundleRequestPayload,
  PrekeyBundleResponsePayloadV2,
  PresencePayload,
  SendMessageAck,
  SendMessagePayload,
  SetNicknamePayload,
  TypingPayload,
} from "./chat.types";

/**
 * WebSocket event names for BRNR.
 *
 * Guardrail:
 * - These string literals must never appear anywhere else in the system.
 * - Import from @brnr/contracts instead.
 */
export const ChatEvents = {
  // Client -> Server (every one is refused with NOT_READY until the hello is acked)
  /** Acked with ClientHelloAck. */
  ClientHello: "chat:client_hello",
  /** Acked with SendMessageAck. */
  SendMessage: "chat:send_message",
  DeleteMessage: "chat:delete_message",
  /** Acked; idempotent. Ends the chat for both seats (reason "wiped"). */
  PanicWipe: "chat:panic_wipe",
  /** Acked before the socket is disconnected. The seat can never be used again (D2). */
  Leave: "chat:leave",
  PrekeyBundlePublish: "chat:prekey_bundle_publish",
  PrekeyBundleRequest: "chat:prekey_bundle_request",
  OneTimePrekeysPublish: "chat:one_time_prekeys_publish",
  TypingStart: "chat:typing_start",
  TypingStop: "chat:typing_stop",
  /** Read receipts: relayed, never stored. */
  MessageSeen: "chat:message_seen",
  /** View once: the recipient's client asks the server to delete the message. */
  MessageBurn: "chat:message_burn",
  /** Chat-scoped nickname, rate-limited. */
  SetNickname: "chat:set_nickname",

  // Server -> Client
  MessageCreated: "chat:message_created",
  MessageDeleted: "chat:message_deleted",
  Error: "chat:error",
  PrekeyBundleResponse: "chat:prekey_bundle_response",
  /** The other seat was claimed for the first time. Never sent on a rejoin. */
  ParticipantJoined: "chat:participant_joined",
  /** A seated participant's sockets went from 0 to 1 or from 1 to 0. */
  Presence: "chat:presence",
  /** A participant left for good (D2). */
  ParticipantLeft: "chat:participant_left",
  /** The chat ended: wiped, blocked, both left, absent past the grace period, or expired. */
  Ended: "chat:ended",
  /** Another socket took this seat (a second tab); this one is disconnected. */
  SeatMoved: "chat:seat_moved",
  NicknameUpdated: "chat:nickname_updated",
} as const;

export type ChatEventName = (typeof ChatEvents)[keyof typeof ChatEvents];

// ── Typed event maps (CQ-14) ─────────────────────────────────────────────────
// For socket.io's Socket<ServerToClientEvents, ClientToServerEvents>, so a payload change
// breaks the build instead of the runtime.
/** The ack of an acked event that returns nothing but success. */
export type OkAck = Readonly<{ ok: true }> | AckError;

export interface ServerToClientEvents {
  [ChatEvents.MessageCreated]: (e: MessageEnvelope) => void;
  [ChatEvents.MessageDeleted]: (e: DeleteEnvelope) => void;
  [ChatEvents.Error]: (e: ErrorPayload) => void;
  [ChatEvents.PrekeyBundleResponse]: (e: PrekeyBundleResponsePayloadV2) => void;
  [ChatEvents.PrekeyBundleRequest]: (e: PrekeyBundleRequestPayload) => void;
  [ChatEvents.ParticipantJoined]: (e: ParticipantJoinedPayload) => void;
  [ChatEvents.Presence]: (e: PresencePayload) => void;
  [ChatEvents.ParticipantLeft]: (e: ParticipantLeftPayload) => void;
  [ChatEvents.Ended]: (e: ChatEndedPayload) => void;
  [ChatEvents.SeatMoved]: (e: Record<string, never>) => void;
  [ChatEvents.NicknameUpdated]: (e: NicknameUpdatedPayload) => void;
  [ChatEvents.TypingStart]: (e: TypingPayload) => void;
  [ChatEvents.TypingStop]: (e: TypingPayload) => void;
  [ChatEvents.MessageSeen]: (e: MessageSeenPayloadV1) => void;
}

export interface ClientToServerEvents {
  [ChatEvents.ClientHello]: (p: ClientHelloPayload, ack: (a: ClientHelloAck) => void) => void;
  [ChatEvents.SendMessage]: (p: SendMessagePayload, ack: (a: SendMessageAck) => void) => void;
  [ChatEvents.DeleteMessage]: (p: DeleteMessagePayload, ack: (a: OkAck) => void) => void;
  [ChatEvents.PanicWipe]: (p: PanicWipePayload, ack: (a: OkAck) => void) => void;
  [ChatEvents.Leave]: (p: LeavePayload, ack: (a: OkAck) => void) => void;
  [ChatEvents.MessageBurn]: (p: MessageBurnPayload, ack: (a: OkAck) => void) => void;
  [ChatEvents.PrekeyBundlePublish]: (p: PrekeyBundlePublishPayloadV2) => void;
  [ChatEvents.PrekeyBundleRequest]: (p: PrekeyBundleRequestPayload) => void;
  [ChatEvents.OneTimePrekeysPublish]: (p: OneTimePrekeysPublishPayloadV2) => void;
  [ChatEvents.TypingStart]: (p: TypingPayload) => void;
  [ChatEvents.TypingStop]: (p: TypingPayload) => void;
  [ChatEvents.MessageSeen]: (p: MessageSeenPayloadV1) => void;
  [ChatEvents.SetNickname]: (p: SetNicknamePayload) => void;
}

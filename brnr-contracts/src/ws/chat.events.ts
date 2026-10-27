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

/**
 * WebSocket event names for BRNR.
 *
 * Guardrail:
 * - These string literals must never appear anywhere else in the system.
 * - Import from @brnr/contracts instead.
 */
export const ChatEvents = {
  // Client -> Server
  ClientHello: "chat:client_hello",
  SendMessage: "chat:send_message",
  DeleteMessage: "chat:delete_message",
  PanicWipe: "chat:panic_wipe",
  PrekeyBundlePublish: "chat:prekey_bundle_publish",
  PrekeyBundleRequest: "chat:prekey_bundle_request",

  // Client -> Server (typing)
  TypingStart: "chat:typing_start",
  TypingStop: "chat:typing_stop",

  // Client -> Server (read receipts — relay only, never stored)
  MessageSeen: "chat:message_seen",

  // Client -> Server (burn after reading — triggers server-side delete + tombstone broadcast)
  MessageBurn: "chat:message_burn",

  // Server -> Client
  ServerHello: "chat:server_hello",
  MessageCreated: "chat:message_created",
  MessageDeleted: "chat:message_deleted",
  ChatWiped: "chat:wiped",
  Error: "chat:error",
  PrekeyBundleResponse: "chat:prekey_bundle_response",
  ParticipantJoined: "chat:participant_joined",
} as const;

export type ChatEventName = (typeof ChatEvents)[keyof typeof ChatEvents];

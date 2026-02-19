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
  KeyShareRequest: "chat:keyshare_request",
  KeyShare: "chat:keyshare",

  // Server -> Client
  ServerHello: "chat:server_hello",
  MessageCreated: "chat:message_created",
  MessageDeleted: "chat:message_deleted",
  ChatWiped: "chat:wiped",
  Error: "chat:error",
} as const;

export type ChatEventName = (typeof ChatEvents)[keyof typeof ChatEvents];

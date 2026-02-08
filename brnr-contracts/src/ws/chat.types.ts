import type { DevicePlatform } from "../rest/devices.dto";
import type { ChatId } from "../chat-id";

export type UUID = string;
export type ISODate = string;

export const MessageBodyType = {
  Plaintext: "plaintext",
} as const;

export type MessageBodyType =
  (typeof MessageBodyType)[keyof typeof MessageBodyType];

export type MessageEnvelope = Readonly<{
  messageId: UUID;
  chatId: ChatId;
  senderDeviceId: UUID;
  createdAt: ISODate;
  ttlSec: number;
  bodyType: MessageBodyType;
  body: string;
  plaintextLen?: number;

  /**
   * Optional correlation id provided by the sender.
   *
   * - Used only for client-side reconciliation (pending -> sent).
   * - Must not be persisted server-side.
   */
  clientMessageId?: UUID;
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
  since?: ISODate;
}>;

export type SyncPayload = Readonly<{
  messages: MessageEnvelope[];
  tombstones: DeleteEnvelope[];
}>;

export type DeviceHelloPayload = Readonly<{
  userId: UUID;
  deviceId: UUID;
  platform: DevicePlatform;
}>;

/**
 * ServerHello reflects the *actual* payload emitted by brnr-api ChatGateway.
 */
export type ServerHelloPayload = Readonly<{
  ok: true;
  device: DeviceHelloPayload;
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
  plaintextLen: number;
  bodyType: MessageBodyType;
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
}>;

export type DeleteMessageAck = Readonly<{
  ok: true;
}>;

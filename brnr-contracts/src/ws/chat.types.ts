export type UUID = string;
export type ISODate = string;

export const MessageBodyType = {
  Plaintext: "plaintext",
} as const;

export type MessageBodyType =
  (typeof MessageBodyType)[keyof typeof MessageBodyType];

export type MessageEnvelope = Readonly<{
  messageId: UUID;
  chatId: UUID;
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
  chatId: UUID;
  requesterDeviceId: UUID;
  deletedAt: ISODate;
}>;

export type ClientHelloPayload = Readonly<{
  accessToken: string;
  deviceId: UUID;
  chatId: UUID;
  since?: ISODate;
}>;

export type ServerHelloPayload = Readonly<{
  ok: true;
  userId: UUID;
  deviceId: UUID;
  chatId: UUID;
}>;

export type ChatErrorCode =
  | "UNAUTHORIZED"
  | "DEVICE_NOT_FOUND"
  | "BAD_PAYLOAD"
  | "CHAT_MISMATCH"
  | "INTERNAL"
  | "CHAT_WIPED";

export type ErrorPayload = Readonly<{
  code: ChatErrorCode;
}>;

export type SendMessagePayload = Readonly<{
  chatId: UUID;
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
  chatId: UUID;
  messageId: UUID;
}>;

export type DeleteMessageAck = Readonly<{
  ok: true;
  deletedAt: ISODate;
}>;

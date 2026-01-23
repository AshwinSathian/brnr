export type UUID = string;
export type ISODate = string;

/**
 * CiphertextBundle is intentionally opaque to keep crypto details out of foundations.
 * It can represent ciphertext + nonce/iv + algorithm/version metadata later.
 */
export type CiphertextBundle = Readonly<{
  v: number;
  alg: string;
  ct: string;
  iv?: string;
  tag?: string;
}>;

export type MessageEnvelope = Readonly<{
  messageId: UUID;
  chatId: UUID;
  senderDeviceId: UUID;
  createdAt: ISODate;
  ttlSec: number;
  body: CiphertextBundle;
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
  | "INTERNAL";

export type ErrorPayload = Readonly<{
  code: ChatErrorCode;
}>;

export type SendMessagePayload = Readonly<{
  chatId: UUID;
  clientMessageId?: UUID;
  createdAt: ISODate;
  plaintextLen: number;
  body: CiphertextBundle;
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

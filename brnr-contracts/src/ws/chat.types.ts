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
}>;

export type DeleteEnvelope = Readonly<{
  messageId: UUID;
  chatId: UUID;
  requesterDeviceId: UUID;
  deletedAt: ISODate;
}>;

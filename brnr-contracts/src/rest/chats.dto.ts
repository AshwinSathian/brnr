import { IsIn, IsString, IsUUID, Matches } from "class-validator";
import { CHAT_TTL_OPTIONS, type ChatTtlOption } from "../limits";

export const BRNR_CHATS_ROUTES = {
  root: "chats",
  availability: "availability",
} as const;

/** A seat secret: 32 random bytes, base64url without padding (D1). */
export const SEAT_SECRET_REGEX = /^[A-Za-z0-9_-]{43}$/;
/** SHA-256 hex of the seat secret's UTF-8 text. */
export const SEAT_SECRET_HASH_REGEX = /^[a-f0-9]{64}$/;
/** An Ed25519 public key, base64url without padding. */
export const SIGN_PK_REGEX = /^[A-Za-z0-9_-]{43}$/;

/**
 * Creates a chat and claims its first seat for the caller (D23): the server generates the
 * code, registers `deviceId` for the calling burner and binds seat 1 to `signPk` and
 * `seatSecretHash`.
 */
export class CreateChatRequestDto {
  @IsIn([...CHAT_TTL_OPTIONS])
  chatTtl!: ChatTtlOption;

  /** The chat-scoped device identity (D3); it is also the participantId. */
  @IsUUID()
  deviceId!: string;

  @IsString()
  @Matches(SIGN_PK_REGEX)
  signPk!: string;

  @IsString()
  @Matches(SEAT_SECRET_HASH_REGEX)
  seatSecretHash!: string;
}

export class CreateChatResponseDto {
  code!: string;
  /** Epoch ms. */
  chatEndsAt!: number;
}

/** The code travels in a POST body, never a URL (D5). */
export class ChatAvailabilityRequestDto {
  @IsString()
  code!: string;
}

/** `unavailable` covers full, ended and wiped alike. */
export type ChatAvailabilityStatus = "not_found" | "waiting" | "unavailable";

export class ChatAvailabilityResponseDto {
  status!: ChatAvailabilityStatus;
}

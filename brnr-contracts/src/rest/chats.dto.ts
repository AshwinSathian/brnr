import type { Bundle } from "brnr-e2ee";
import { IsIn, IsString, IsUUID, Matches } from "class-validator";
import { CHAT_TTL_OPTIONS, type ChatTtlOption } from "../limits";
import { BOX_PK_REGEX, SEAT_SECRET_HASH_REGEX } from "./constants";

/**
 * Creates a chat and claims its first seat for the caller (D23): the server generates the
 * code, registers `deviceId` for the calling burner and binds seat 1 to `boxPk` and
 * `seatSecretHash`.
 */
export class CreateChatRequestDto {
  @IsIn([...CHAT_TTL_OPTIONS])
  chatTtl!: ChatTtlOption;

  /** The chat-scoped device identity (D3); it is also the participantId. */
  @IsUUID()
  deviceId!: string;

  @IsString()
  @Matches(BOX_PK_REGEX)
  boxPk!: string;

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
  /**
   * The creator's published bundle, only while the chat is open, seat 2 is free and a bundle is
   * stored. Public data: the joiner checks it against the invite's commitment before it claims.
   */
  bundle?: Bundle;
}

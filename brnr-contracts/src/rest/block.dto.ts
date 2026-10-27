import { IsString, Matches } from "class-validator";
import { SEAT_SECRET_REGEX } from "./chats.dto";

export const BRNR_BLOCK_ROUTES = {
  root: "chats",
  block: "block",
} as const;

/** Authorised by the caller's seat secret (G1), never by a deviceId. Ends the chat ("frozen"). */
export class BlockChatRequestDto {
  @IsString()
  code!: string;

  @IsString()
  @Matches(SEAT_SECRET_REGEX)
  seatSecret!: string;
}

export class BlockChatResponseDto {
  ok!: true;
}

import { IsUUID, Matches } from "class-validator";
import { PARTICIPANT_ID_REGEX } from "../ws/chat.types";

export const BRNR_BLOCK_ROUTES = {
  root: "chats",
  blockPattern: ":chatId/block",
} as const;

export class BlockChatRequestDto {
  /** The blocker's own participantId in this chat — used to authorize the freeze and to spare their own live socket from the disconnect sweep. */
  @Matches(PARTICIPANT_ID_REGEX)
  participantId!: string;

  /**
   * The blocker's own deviceId. Verified server-side against DeviceRepo for
   * the caller's current userId before being trusted as the authorization
   * key — deviceId is the durable identity (survives a browser restart),
   * unlike the burner userId which is session-scoped.
   */
  @IsUUID()
  deviceId!: string;
}

export class BlockChatResponseDto {
  ok!: true;
}

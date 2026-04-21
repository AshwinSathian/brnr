export const BRNR_CHATS_ROUTES = {
  root: "chats",
  availabilityPattern: ":chatId/availability",
  availabilitySuffix: "availability",
} as const;

/** `open` = no one connected; `waiting` = one participant; `full` = at capacity (2/2). */
export type ChatRoomStatus = "open" | "waiting" | "full";

export class BrnrChatAvailabilityResponseDto {
  participantCount!: 0 | 1 | 2;
  status!: ChatRoomStatus;
}

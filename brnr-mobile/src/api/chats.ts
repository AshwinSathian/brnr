import {
  BRNR_CHATS_ROUTES,
  type BrnrChatAvailabilityResponseDto,
} from "@brnr/contracts";
import { apiRequest } from "./client";

export async function getChatAvailability(
  chatId: string,
): Promise<BrnrChatAvailabilityResponseDto> {
  const path = `${BRNR_CHATS_ROUTES.root}/${chatId}/${BRNR_CHATS_ROUTES.availabilitySuffix}`;
  return apiRequest<BrnrChatAvailabilityResponseDto>({
    method: "GET",
    path,
    auth: true,
  });
}

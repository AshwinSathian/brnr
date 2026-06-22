import type { BrnrChatAvailabilityResponseDto, ChatId } from "@brnr/contracts";
import { apiRequest } from "./client";

export async function checkChatAvailability(
  chatId: ChatId,
): Promise<BrnrChatAvailabilityResponseDto> {
  return apiRequest<BrnrChatAvailabilityResponseDto>({
    method: "GET",
    path: `chats/${chatId}/availability`,
    auth: true,
  });
}

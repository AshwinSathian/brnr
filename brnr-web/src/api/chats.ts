import type {
  BlockChatRequestDto,
  BlockChatResponseDto,
  BrnrChatAvailabilityResponseDto,
  ChatId,
  ReportBundleRequestDto,
  ReportBundleResponseDto,
} from "@brnr/contracts";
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

export async function submitReport(
  chatId: ChatId,
  dto: ReportBundleRequestDto,
): Promise<ReportBundleResponseDto> {
  return apiRequest<ReportBundleResponseDto>({
    method: "POST",
    path: `chats/${chatId}/reports`,
    body: dto,
    auth: true,
  });
}

export async function blockChat(
  chatId: ChatId,
  dto: BlockChatRequestDto,
): Promise<BlockChatResponseDto> {
  return apiRequest<BlockChatResponseDto>({
    method: "POST",
    path: `chats/${chatId}/block`,
    body: dto,
    auth: true,
  });
}

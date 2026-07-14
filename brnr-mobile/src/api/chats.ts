import {
  BRNR_BLOCK_ROUTES,
  BRNR_CHATS_ROUTES,
  BRNR_REPORTS_ROUTES,
  type BlockChatRequestDto,
  type BlockChatResponseDto,
  type BrnrChatAvailabilityResponseDto,
  type ReportBundleRequestDto,
  type ReportBundleResponseDto,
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

export async function submitReport(
  chatId: string,
  dto: ReportBundleRequestDto,
): Promise<ReportBundleResponseDto> {
  const path = `${BRNR_REPORTS_ROUTES.root}/${chatId}/reports`;
  return apiRequest<ReportBundleResponseDto>({
    method: "POST",
    path,
    auth: true,
    body: dto,
  });
}

export async function blockChat(
  chatId: string,
  dto: BlockChatRequestDto,
): Promise<BlockChatResponseDto> {
  const path = `${BRNR_BLOCK_ROUTES.root}/${chatId}/block`;
  return apiRequest<BlockChatResponseDto>({
    method: "POST",
    path,
    auth: true,
    body: dto,
  });
}

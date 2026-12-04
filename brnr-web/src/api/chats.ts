import type {
  ChatAvailabilityResponseDto,
  ChatId,
  ChatTtlOption,
  CreateChatResponseDto,
  ReportCategory,
  ReportDisclosureItem,
  ReportResponseDto,
} from "@brnr/contracts";
import { apiRequest, markDeviceRegistered } from "./client";
import { newSeatMaterial, saveSeat, seatSecretHash } from "../crypto/e2ee";

/**
 * Creates a chat: a fresh chat identity and seat secret, then POST /v1/chats claims seat 1
 * and registers the device (D23). The seat, with the chat's prekey, is stored only once the
 * server answered; a lost answer leaves an unused chat on the server, never a half seat here.
 */
export async function createChat(chatTtl: ChatTtlOption): Promise<ChatId> {
  const { identity, secret } = newSeatMaterial();
  const res = await apiRequest<CreateChatResponseDto>({
    method: "POST",
    path: "chats",
    body: {
      chatTtl,
      deviceId: identity.deviceId,
      boxPk: identity.boxPk,
      seatSecretHash: await seatSecretHash(secret),
    },
    auth: true,
  });
  await saveSeat(res.code, identity, secret, { chatEndsAt: res.chatEndsAt, claimed: true, creator: true });
  markDeviceRegistered(identity.deviceId);
  return res.code;
}

/** The code travels in the body, never the URL (D5); the invite never travels at all. */
export function checkChatAvailability(code: ChatId): Promise<ChatAvailabilityResponseDto> {
  return apiRequest<ChatAvailabilityResponseDto>({
    method: "POST",
    path: "chats/availability",
    body: { code },
    auth: true,
  });
}

export async function submitReport(
  code: ChatId,
  seatSecret: string,
  category: ReportCategory,
  items: ReportDisclosureItem[],
  note?: string,
): Promise<ReportResponseDto> {
  return apiRequest<ReportResponseDto>({
    method: "POST",
    path: "chats/reports",
    body: { code, seatSecret, category, items, ...(note ? { note } : {}) },
    auth: true,
  });
}



import type {
  BlockChatResponseDto,
  ChatAvailabilityStatus,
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
 * and registers the device (D23). The seat is stored only once the server answered; a lost
 * answer leaves an unused chat on the server, never a half seat here.
 */
export async function createChat(chatTtl: ChatTtlOption): Promise<ChatId> {
  const { identity, secret } = newSeatMaterial();
  const res = await apiRequest<CreateChatResponseDto>({
    method: "POST",
    path: "chats",
    body: {
      chatTtl,
      deviceId: identity.deviceId,
      signPk: identity.signPk,
      seatSecretHash: await seatSecretHash(secret),
    },
    auth: true,
  });
  await saveSeat(res.code, identity, secret, { chatEndsAt: res.chatEndsAt, claimed: true });
  markDeviceRegistered(identity.deviceId);
  return res.code;
}

/** The code travels in the body, never the URL (D5). */
export async function checkChatAvailability(code: ChatId): Promise<ChatAvailabilityStatus> {
  return (
    await apiRequest<{ status: ChatAvailabilityStatus }>({
      method: "POST",
      path: "chats/availability",
      body: { code },
      auth: true,
    })
  ).status;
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

export async function blockChat(code: ChatId, seatSecret: string): Promise<BlockChatResponseDto> {
  return apiRequest<BlockChatResponseDto>({
    method: "POST",
    path: "chats/block",
    body: { code, seatSecret },
    auth: true,
  });
}

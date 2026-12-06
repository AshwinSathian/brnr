import type {
  ChatAvailabilityResponseDto,
  ChatId,
  ChatTtlOption,
  CreateChatResponseDto,
  ReportCategory,
  ReportDisclosureItem,
  ReportResponseDto,
} from "@brnr/contracts";
import { apiPost } from "./client";
import type { CreateProof } from "../lib/turnstile";
import { newSeatMaterial, saveSeat, seatSecretHash } from "../crypto/e2ee";

/**
 * Creates a chat: a fresh chat identity and seat secret, then POST /v1/chats claims seat 1. The
 * seat, with the chat's prekey, is stored only once the server answered; a lost answer leaves an
 * unused chat on the server, never a half seat here.
 */
export async function createChat(chatTtl: ChatTtlOption, proof?: CreateProof): Promise<ChatId> {
  const { identity, secret } = newSeatMaterial();
  const res = await apiPost<CreateChatResponseDto>("chats", {
    chatTtl,
    deviceId: identity.deviceId,
    boxPk: identity.boxPk,
    seatSecretHash: await seatSecretHash(secret),
    ...proof,
  });
  await saveSeat(res.code, identity, secret, { chatEndsAt: res.chatEndsAt, claimed: true, creator: true });
  return res.code;
}

/** The code travels in the body, never the URL (D5); the invite never travels at all. */
export function checkChatAvailability(code: ChatId): Promise<ChatAvailabilityResponseDto> {
  return apiPost<ChatAvailabilityResponseDto>("chats/availability", { code });
}

export async function submitReport(
  code: ChatId,
  seatSecret: string,
  category: ReportCategory,
  items: ReportDisclosureItem[],
  note?: string,
): Promise<ReportResponseDto> {
  return apiPost<ReportResponseDto>("chats/reports", { code, seatSecret, category, items, ...(note ? { note } : {}) });
}



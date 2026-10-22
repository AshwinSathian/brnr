import type { ChatId, ParticipantId } from "@brnr/contracts";
import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";

const participantKey = (chatId: ChatId) => `brnr.chat.participant.${chatId}`;
const fallbackCache = new Map<ChatId, ParticipantId>();

/** The per-chat participant id, persisted so the device can rejoin the same chat. */
export async function getOrCreateChatParticipantId(chatId: ChatId): Promise<ParticipantId> {
  const cached = fallbackCache.get(chatId);
  if (cached) return cached;
  try {
    const existing = await SecureStore.getItemAsync(participantKey(chatId));
    if (existing) {
      fallbackCache.set(chatId, existing);
      return existing;
    }
  } catch {
    // Continue with a generated id.
  }
  const participantId = Crypto.randomUUID().replace(/-/g, "");
  fallbackCache.set(chatId, participantId);
  try {
    await SecureStore.setItemAsync(participantKey(chatId), participantId);
  } catch {
    // Non-fatal: keep the in-memory id for this app session.
  }
  return participantId;
}

export async function forgetChatParticipantId(chatId: ChatId): Promise<void> {
  fallbackCache.delete(chatId);
  await SecureStore.deleteItemAsync(participantKey(chatId));
}

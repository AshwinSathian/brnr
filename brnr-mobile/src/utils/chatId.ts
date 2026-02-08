import { CHAT_ID_LENGTH, type ChatId } from "@brnr/contracts";
import * as Crypto from "expo-crypto";

const CHAT_ID_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
const RANDOM_BYTE_MAX_UNBIASED = 252;

export function generateChatId(): ChatId {
  let out = "";

  while (out.length < CHAT_ID_LENGTH) {
    const random = Crypto.getRandomBytes(CHAT_ID_LENGTH * 2);
    for (const value of random) {
      if (value >= RANDOM_BYTE_MAX_UNBIASED) continue;
      out += CHAT_ID_ALPHABET[value % CHAT_ID_ALPHABET.length];
      if (out.length === CHAT_ID_LENGTH) {
        return out as ChatId;
      }
    }
  }

  return out as ChatId;
}

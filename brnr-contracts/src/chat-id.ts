export type ChatId = string;

export const CHAT_ID_LENGTH = 12;
export const CHAT_ID_REGEX = /^[a-z0-9]{12}$/;

export function isValidChatId(v: string): v is ChatId {
  return CHAT_ID_REGEX.test(v);
}

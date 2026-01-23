import { CHAT_ROOM_PREFIX } from '@brnr/contracts';

export const chatRoom = (chatId: string): string =>
  `${CHAT_ROOM_PREFIX}${chatId}`;

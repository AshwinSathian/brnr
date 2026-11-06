import { normalizeRedisPrefix } from '../common/constants/redis.constants';

/** Every Redis key of one chat. All but `record` are deleted when the chat ends. */
export function chatKeys(prefixRaw: string, chatId: string) {
  const p = normalizeRedisPrefix(prefixRaw);
  const chat = `${p}chat:${chatId}`;
  return {
    /** HASH: state, endReason, endedBy, endedAt, ttlOption, ttlSec, createdAt, chatEndsAt, absentSince. */
    record: `${chat}:record`,
    /** HASH p:<participantId> → seat JSON. */
    seats: `${chat}:seats`,
    /** HASH participantId → nickname. */
    nick: `${chat}:nick`,
    /** ZSET messageId by server createdAt (ms). */
    msgs: `${chat}:msgs`,
    /** HASH <senderDeviceId>:<clientMessageId> → {messageId, createdAt, expiresAt}: resends store once (COR-7). */
    sent: `${chat}:sent`,
    msg: (messageId: string) => `${p}msg:${chatId}:${messageId}`,
  };
}

/** ZSET chatId → grace deadline (ms) for session chats with no one online (D7). */
export function graceKey(prefixRaw: string): string {
  return `${normalizeRedisPrefix(prefixRaw)}grace`;
}

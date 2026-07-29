import {
  REDIS_KEYS,
  normalizeRedisPrefix,
} from '../common/constants/redis.constants';

export function msgKey(
  prefixRaw: string,
  chatId: string,
  messageId: string,
): string {
  const prefix = normalizeRedisPrefix(prefixRaw);
  return `${prefix}${REDIS_KEYS.MSG}:${chatId}:${messageId}`;
}

export function chatMsgsIndexKey(prefixRaw: string, chatId: string): string {
  const prefix = normalizeRedisPrefix(prefixRaw);
  return `${prefix}${REDIS_KEYS.CHAT}:${chatId}:${REDIS_KEYS.MSGS}`;
}

export function chatTombstoneKey(prefixRaw: string, chatId: string): string {
  const prefix = normalizeRedisPrefix(prefixRaw);
  return `${prefix}${REDIS_KEYS.CHAT}:${chatId}:${REDIS_KEYS.TOMB}`;
}

/**
 * Single canonical key for a chat's scalar state (ttlOption/wiped/frozen) —
 * see ChatRecordRepo. Replaces the formerly-independent chatTtlKey /
 * chatWipeKey / chatFrozenKey.
 */
export function chatRecordKey(prefixRaw: string, chatId: string): string {
  const prefix = normalizeRedisPrefix(prefixRaw);
  return `${prefix}${REDIS_KEYS.CHAT}:${chatId}:${REDIS_KEYS.RECORD}`;
}

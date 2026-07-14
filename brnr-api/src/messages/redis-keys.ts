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

export function chatWipeKey(prefixRaw: string, chatId: string): string {
  const prefix = normalizeRedisPrefix(prefixRaw);
  return `${prefix}${REDIS_KEYS.CHAT}:${chatId}:${REDIS_KEYS.WIPED}`;
}

export function chatTtlKey(prefixRaw: string, chatId: string): string {
  const prefix = normalizeRedisPrefix(prefixRaw);
  return `${prefix}${REDIS_KEYS.CHAT}:${chatId}:${REDIS_KEYS.TTL}`;
}

export function chatFrozenKey(prefixRaw: string, chatId: string): string {
  const prefix = normalizeRedisPrefix(prefixRaw);
  return `${prefix}${REDIS_KEYS.CHAT}:${chatId}:${REDIS_KEYS.FROZEN}`;
}

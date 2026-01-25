export const REDIS_KEYS = {
  MSG: 'msg',
  CHAT: 'chat',
  MSGS: 'msgs',
  TOMB: 'tomb',
  WIPED: 'wiped',
} as const;

/**
 * Defensive: ensure prefixes are consistent and prevent subtle keyspace splits.
 */
export function normalizeRedisPrefix(prefix: string): string {
  return prefix.endsWith(':') ? prefix : `${prefix}:`;
}

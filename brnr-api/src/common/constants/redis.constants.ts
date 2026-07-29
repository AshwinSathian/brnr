export const REDIS_KEYS = {
  MSG: 'msg',
  CHAT: 'chat',
  MSGS: 'msgs',
  TOMB: 'tomb',
  /** Canonical chat-level scalar record (ttlOption/wiped/frozen) — see ChatRecordRepo. */
  RECORD: 'record',
  REPORT: 'report',
  REPORTS_INDEX: 'reports:index',
} as const;

/**
 * Defensive: ensure prefixes are consistent and prevent subtle keyspace splits.
 */
export function normalizeRedisPrefix(prefix: string): string {
  return prefix.endsWith(':') ? prefix : `${prefix}:`;
}

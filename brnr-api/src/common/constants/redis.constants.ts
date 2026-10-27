export const REDIS_KEYS = {
  REPORT: 'report',
  REPORTS_INDEX: 'reports:index',
} as const;

/**
 * Defensive: ensure prefixes are consistent and prevent subtle keyspace splits.
 */
export function normalizeRedisPrefix(prefix: string): string {
  return prefix.endsWith(':') ? prefix : `${prefix}:`;
}

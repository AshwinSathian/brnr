import {
  REDIS_KEYS,
  normalizeRedisPrefix,
} from '../common/constants/redis.constants';

export function reportKey(prefixRaw: string, reportId: string): string {
  const prefix = normalizeRedisPrefix(prefixRaw);
  return `${prefix}${REDIS_KEYS.REPORT}:${reportId}`;
}

export function reportsIndexKey(prefixRaw: string): string {
  const prefix = normalizeRedisPrefix(prefixRaw);
  return `${prefix}${REDIS_KEYS.REPORTS_INDEX}`;
}

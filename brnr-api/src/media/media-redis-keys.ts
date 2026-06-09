import { normalizeRedisPrefix } from '../common/constants/redis.constants';

export function mediaKey(prefixRaw: string, mediaId: string): string {
  const prefix = normalizeRedisPrefix(prefixRaw);
  return `${prefix}media:${mediaId}`;
}

export function mediaKeyPattern(prefixRaw: string): string {
  const prefix = normalizeRedisPrefix(prefixRaw);
  return `${prefix}media:*`;
}

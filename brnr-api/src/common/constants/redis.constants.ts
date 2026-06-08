export const REDIS_KEYS = {
  MSG: 'msg',
  CHAT: 'chat',
  MSGS: 'msgs',
  TOMB: 'tomb',
  WIPED: 'wiped',
  TTL: 'ttl',
} as const;

export const MATCHMAKING_KEYS = {
  /** FIFO list of userIds waiting for a random match. */
  QUEUE: 'randchat:queue',
  /** Existence flag: userId is currently in the queue. TTL = QUEUE_ENTRY_TTL_SEC. */
  QUEUED: 'randchat:queued',
  /** Existence flag: userId has opted in to random chat. No TTL. */
  AVAIL: 'randchat:avail',
  /** Short-lived pending match record so an offline user can reconnect. TTL = PENDING_MATCH_TTL_SEC. */
  PENDING: 'randchat:pending',
} as const;

export const MATCHMAKING_LIMITS = {
  /** Auto-expire queue slot when the user's WS disconnects without LeaveQueue. */
  QUEUE_ENTRY_TTL_SEC: 120,
  /** How long we hold a generated chatId for an offline matched user before expiring. */
  PENDING_MATCH_TTL_SEC: 60,
  /** Hard cap on queue depth — oldest entries beyond this are silently dropped. */
  QUEUE_MAX_DEPTH: 1000,
} as const;

/**
 * Defensive: ensure prefixes are consistent and prevent subtle keyspace splits.
 */
export function normalizeRedisPrefix(prefix: string): string {
  return prefix.endsWith(':') ? prefix : `${prefix}:`;
}

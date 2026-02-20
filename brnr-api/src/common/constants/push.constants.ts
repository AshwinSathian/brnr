export const PUSH_NOTIFICATION_STRINGS = {
  title: 'New message',
  body: 'New message',
} as const;

export const PUSH_DATA_KEYS = {
  type: 'type',
  wakeToken: 'wakeToken',
} as const;

export const PUSH_DATA_VALUES = {
  type: 'wake_v1',
} as const;

/**
 * Push is wake-up only, not a delivery guarantee.
 * Keep TTL small so providers don't store a stale "wake" longer than needed.
 */
export const PUSH_DEFAULTS = {
  ttlSec: 600,
  minTtlSec: 300,
  maxTtlSec: 900,
} as const;

/**
 * V1 presence is socket-based. TTL is reserved for future heartbeat/lastSeen logic.
 */
export const PRESENCE_DEFAULTS = {
  ttlSec: 90,
} as const;

export function buildWakeData(input: {
  wakeToken: string;
}): Record<string, string> {
  return {
    [PUSH_DATA_KEYS.type]: PUSH_DATA_VALUES.type,
    [PUSH_DATA_KEYS.wakeToken]: input.wakeToken,
  };
}

export const PUSH_NOTIFICATION_STRINGS = {
  title: 'New message',
  body: 'New message',
} as const;

export const PUSH_DATA_KEYS = {
  wake: 'wake',
  chatId: 'chatId',
  messageId: 'messageId',
} as const;

export const PUSH_DATA_VALUES = {
  wake: '1',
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
  chatId: string;
  messageId?: string;
}): Record<string, string> {
  const data: Record<string, string> = {
    [PUSH_DATA_KEYS.wake]: PUSH_DATA_VALUES.wake,
    [PUSH_DATA_KEYS.chatId]: input.chatId,
  };

  if (input.messageId) {
    data[PUSH_DATA_KEYS.messageId] = input.messageId;
  }

  return data;
}

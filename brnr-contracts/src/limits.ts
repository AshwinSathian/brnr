export const MAX_MESSAGE_LEN = 1000 as const;
export const MAX_MESSAGE_BODY_LEN = 2048 as const;
/**
 * Cap on an E2EE message body: the canonical JSON of one MessageV3, equal to brnr-e2ee's
 * LIMITS.MAX_WIRE_BYTES (SPEC §15, §16 item 9). brnr-api asserts the two agree.
 */
export const MAX_E2EE_BODY_BYTES = 16384 as const;
export const MESSAGE_TTL_SEC = 86400 as const;
export const REDIS_PREFIX = "brnr:" as const;
export const CHAT_ROOM_PREFIX = "chat:" as const;

export const CHAT_TTL_OPTIONS = ["1h", "4h", "24h", "session"] as const;
export type ChatTtlOption = (typeof CHAT_TTL_OPTIONS)[number];

export const CHAT_TTL_SEC: Readonly<Record<Exclude<ChatTtlOption, "session">, number>> = {
  "1h": 3600,
  "4h": 14400,
  "24h": MESSAGE_TTL_SEC,
} as const;

/** Max length of a chat-scoped nickname. Chat-scoped, ephemeral, no crypto role. */
export const NICKNAME_MAX_LEN = 24 as const;

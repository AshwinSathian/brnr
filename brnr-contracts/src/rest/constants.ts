/**
 * REST values the web uses, kept out of the decorated DTO files so a bundle that imports them
 * doesn't pull in class-validator (ZCQ-3). The DTO files import from here.
 */
export const BRNR_AUTH_ROUTES = {
  root: "auth",
  burner: "burner",
  refresh: "refresh",
  me: "me",
} as const;

export enum BrnrJwtTokenType {
  Access = "access",
  Refresh = "refresh",
}

// convenience constant to avoid enum “magic” at callsites
export const BRNR_JWT_TOKEN_TYPE = BrnrJwtTokenType;

export const BRNR_BLOCK_ROUTES = {
  root: "chats",
  block: "block",
} as const;

export const BRNR_CHATS_ROUTES = {
  root: "chats",
  availability: "availability",
} as const;

/** A seat secret: 32 random bytes, base64url without padding (D1). */
export const SEAT_SECRET_REGEX = /^[A-Za-z0-9_-]{43}$/;
/** SHA-256 hex of the seat secret's UTF-8 text. */
export const SEAT_SECRET_HASH_REGEX = /^[a-f0-9]{64}$/;
/** An X25519 public key: canonical base64url of 32 bytes (the last char leaves 2 spare bits zero). */
export const BOX_PK_REGEX = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;

export const BRNR_DEVICES_ROUTES = {
  root: "devices",
  register: "register",
  revoke: "revoke",
} as const;

export enum DevicePlatform {
  Ios = "ios",
  Android = "android",
  Web = "web",
}

export const BRNR_REPORTS_ROUTES = {
  root: "chats",
  reports: "reports",
} as const;

export const REPORT_CATEGORIES = [
  "SPAM",
  "THREATENING",
  "INAPPROPRIATE",
  "OTHER",
] as const;

export type ReportCategory = (typeof REPORT_CATEGORIES)[number];

/** A report carries at most 20 messages. */
export const REPORT_MAX_MESSAGES = 20 as const;
export const REPORT_NOTE_MAX_LEN = 500 as const;

/** Reports are retained 30 days for founder review, then auto-purged. */
export const REPORT_TTL_SEC = 2_592_000 as const;

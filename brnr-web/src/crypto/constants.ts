export const E2EE_V2 = {
  VERSION: 2 as const,
  STORAGE_NS: "brnr.e2ee.v2" as const,
  DEBUG_TAG: "e2ee_v2" as const,
  MAX_SKIPPED_KEYS: 256,
  MAX_SKIP_GAP: 1024,
  SIGNED_PREKEY_ROTATION_MS: 7 * 24 * 60 * 60 * 1000,
} as const;

export const E2EE_V2_ERRORS = {
  InvalidHeader: "E2EE_V2_INVALID_HEADER",
  InvalidMessageNumber: "E2EE_V2_INVALID_MESSAGE_NUMBER",
  ReplayOrTooOld: "E2EE_V2_REPLAY_OR_TOO_OLD",
  SkipWindowExceeded: "E2EE_V2_SKIP_WINDOW_EXCEEDED",
  MissingSendChain: "E2EE_V2_MISSING_SEND_CHAIN",
  MissingHandshake: "E2EE_V2_MISSING_HANDSHAKE",
  InvalidAssociatedData: "E2EE_V2_INVALID_ASSOCIATED_DATA",
} as const;

export const E2EE_V2_STORAGE_KEYS = {
  session: (chatId: string, peerParticipantId: string) =>
    `${E2EE_V2.STORAGE_NS}.session.${chatId}.${peerParticipantId}`,
  prekeyInventory: `${E2EE_V2.STORAGE_NS}.prekeys.inventory`,
  prekeyRotationAt: `${E2EE_V2.STORAGE_NS}.prekeys.rotationAt`,
} as const;

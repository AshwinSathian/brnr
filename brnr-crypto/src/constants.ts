export const E2EE = {
  VERSION: 1 as const,
  STORAGE_NS: "brnr.e2ee" as const,
  DEBUG_TAG: "e2ee" as const,
  MAX_SKIPPED_KEYS: 256,
  // M-5: aligned to MAX_SKIPPED_KEYS. A gap larger than the skipped-key
  // store can even retain is rejected outright instead of computing and
  // immediately discarding chain hashes beyond what MAX_SKIPPED_KEYS keeps.
  MAX_SKIP_GAP: 256,
  SIGNED_PREKEY_ROTATION_MS: 7 * 24 * 60 * 60 * 1000,
} as const;

export const E2EE_ERRORS = {
  InvalidHeader: "E2EE_INVALID_HEADER",
  InvalidMessageNumber: "E2EE_INVALID_MESSAGE_NUMBER",
  ReplayOrTooOld: "E2EE_REPLAY_OR_TOO_OLD",
  SkipWindowExceeded: "E2EE_SKIP_WINDOW_EXCEEDED",
  MissingSendChain: "E2EE_MISSING_SEND_CHAIN",
  MissingHandshake: "E2EE_MISSING_HANDSHAKE",
  InvalidAssociatedData: "E2EE_INVALID_ASSOCIATED_DATA",
  // The handshake references a one-time prekey id but the responder wasn't
  // given the matching local private key — the caller must look it up (and
  // delete it on use) before calling initializeAsResponderFromHandshake.
  MissingLocalOtp: "E2EE_MISSING_LOCAL_OTP",
  // Decryption succeeded (authentic ciphertext) but the padded plaintext
  // buffer itself was malformed — should never happen for a genuine BRNR
  // sender; indicates a bug or a non-BRNR sender crafting valid-looking
  // ciphertext some other way.
  InvalidPadding: "E2EE_INVALID_PADDING",
} as const;

export const E2EE_STORAGE_KEYS = {
  session: (chatId: string, peerParticipantId: string) =>
    `${E2EE.STORAGE_NS}.session.${chatId}.${peerParticipantId}`,
  prekeyInventory: `${E2EE.STORAGE_NS}.prekeys.inventory`,
  prekeyRotationAt: `${E2EE.STORAGE_NS}.prekeys.rotationAt`,
} as const;

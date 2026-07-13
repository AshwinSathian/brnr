/**
 * @brnr/crypto — shared E2EE double-ratchet + KDF protocol logic, consumed by
 * both brnr-web and brnr-mobile. Contains pure protocol code only; storage
 * and PRNG seeding remain platform-specific and live in each client.
 *
 * There is exactly one suite: Double Ratchet with X3DH-style bootstrap (up to
 * 4-DH when a one-time prekey is available) and an RFC 5869 HKDF-SHA256 KDF.
 */
export { E2EE, E2EE_ERRORS, E2EE_STORAGE_KEYS } from "./constants";
export {
  initializeAsInitiator,
  initializeAsResponderFromHandshake,
  encryptRatchetMessage,
  decryptRatchetMessage,
  serializeState,
  deserializeState,
  buildAssociatedData,
  type DHPair,
  type DoubleRatchetState,
} from "./doubleRatchet";

export { hkdfSha256 } from "./kdf";

export {
  computeSafetyNumber,
  formatSafetyNumber,
  type SafetyNumberGroups,
} from "./safetyNumber";

export {
  PaddingError,
  padPlaintext,
  plaintextByteLenBucket,
  unpadPlaintext,
} from "./padding";

export {
  buildDeviceBundleSigningPayload,
  isValidBundle,
  signDeviceBundlePayload,
  verifyDeviceBundle,
  type BundleVerificationResult,
} from "./bundleVerification";

export {
  bytesToB64,
  b64ToBytes,
  bytesToUtf8,
  utf8ToBytes,
  concatBytes,
} from "./codec";

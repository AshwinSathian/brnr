import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * Report bundles are the first *plaintext* BRNR ever stores server-side —
 * every other Redis write is already E2EE ciphertext at rest by construction.
 * This gives report bundles their own application-level AES-256-GCM
 * encryption-at-rest layer rather than relying on "Redis already holds
 * ciphertext" like message storage does. See docs/relaunch/03-engineering-architecture.md §4.1.
 */
const AES_ALGO = 'aes-256-gcm';
const IV_LEN_BYTES = 12;
export const REPORT_ENCRYPTION_KEY_LEN_BYTES = 32;

export type EncryptedPayload = Readonly<{
  ivB64: string;
  authTagB64: string;
  ciphertextB64: string;
}>;

export function reportEncryptionKeyFromHex(hex: string): Buffer {
  const key = Buffer.from(hex, 'hex');
  if (key.length !== REPORT_ENCRYPTION_KEY_LEN_BYTES) {
    throw new Error(
      `REPORT_BUNDLE_ENCRYPTION_KEY must decode to ${REPORT_ENCRYPTION_KEY_LEN_BYTES} bytes`,
    );
  }
  return key;
}

export function encryptReportPayload(
  key: Buffer,
  plaintext: string,
): EncryptedPayload {
  const iv = randomBytes(IV_LEN_BYTES);
  const cipher = createCipheriv(AES_ALGO, key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return {
    ivB64: iv.toString('base64'),
    authTagB64: authTag.toString('base64'),
    ciphertextB64: ciphertext.toString('base64'),
  };
}

export function decryptReportPayload(
  key: Buffer,
  payload: EncryptedPayload,
): string {
  const decipher = createDecipheriv(
    AES_ALGO,
    key,
    Buffer.from(payload.ivB64, 'base64'),
  );
  decipher.setAuthTag(Buffer.from(payload.authTagB64, 'base64'));
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(payload.ciphertextB64, 'base64')),
    decipher.final(),
  ]);
  return plaintext.toString('utf8');
}

import { randomBytes } from 'node:crypto';
import {
  decryptReportPayload,
  encryptReportPayload,
  reportEncryptionKeyFromHex,
} from './report-crypto';

describe('report-crypto', () => {
  const key = randomBytes(32);

  it('round-trips plaintext through encrypt/decrypt', () => {
    const plaintext = JSON.stringify({ category: 'SPAM', note: 'hello world' });
    const encrypted = encryptReportPayload(key, plaintext);

    expect(encrypted.ivB64).toBeTruthy();
    expect(encrypted.authTagB64).toBeTruthy();
    expect(encrypted.ciphertextB64).toBeTruthy();
    // Ciphertext must not leak the plaintext category string.
    expect(
      Buffer.from(encrypted.ciphertextB64, 'base64').toString('utf8'),
    ).not.toContain('SPAM');

    expect(decryptReportPayload(key, encrypted)).toBe(plaintext);
  });

  it('produces different ciphertext for the same plaintext (random IV)', () => {
    const plaintext = 'same plaintext';
    const a = encryptReportPayload(key, plaintext);
    const b = encryptReportPayload(key, plaintext);
    expect(a.ciphertextB64).not.toBe(b.ciphertextB64);
    expect(a.ivB64).not.toBe(b.ivB64);
  });

  it('rejects a tampered ciphertext (GCM auth tag mismatch)', () => {
    const encrypted = encryptReportPayload(key, 'authentic payload');
    const tamperedBytes = Buffer.from(encrypted.ciphertextB64, 'base64');
    tamperedBytes[0] = (tamperedBytes[0] ?? 0) ^ 0xff;

    expect(() =>
      decryptReportPayload(key, {
        ...encrypted,
        ciphertextB64: tamperedBytes.toString('base64'),
      }),
    ).toThrow();
  });

  it('rejects a wrong decryption key', () => {
    const encrypted = encryptReportPayload(key, 'authentic payload');
    const wrongKey = randomBytes(32);
    expect(() => decryptReportPayload(wrongKey, encrypted)).toThrow();
  });

  it('reportEncryptionKeyFromHex rejects a key of the wrong length', () => {
    expect(() => reportEncryptionKeyFromHex('aa'.repeat(16))).toThrow();
    expect(() => reportEncryptionKeyFromHex('aa'.repeat(32))).not.toThrow();
  });
});

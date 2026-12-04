import {
  MAX_E2EE_BODY_BYTES,
  type PublishedDeviceBundle,
} from '@brnr/contracts';
import { createE2ee, isE2eeError } from 'brnr-e2ee';

/** The server's brnr-e2ee instance: bundle checks and canonical message checks only. */
export const e2ee = createE2ee();

function e2eeFailure<T>(fn: () => T): T | null {
  try {
    return fn();
  } catch (err) {
    if (isE2eeError(err)) return null;
    throw err;
  }
}

/**
 * A published device bundle: strict parse, key checks and both signatures (SPEC §5.4), no
 * OTP attached, and bound to the authenticated device. Null on any failure.
 */
export function verifiedPublishedBundle(
  raw: unknown,
  deviceId: string,
): PublishedDeviceBundle | null {
  return e2eeFailure(() => {
    const b = e2ee.parseBundle(raw);
    e2ee.verifyDeviceBundle(b);
    if (b.otp !== undefined || b.deviceId !== deviceId) return null;
    return b;
  });
}

/**
 * An E2EE message body is accepted only as the canonical JSON of a valid MessageV2 within
 * MAX_WIRE_BYTES (SPEC §14, §19.9), whose associated data names this chat and the sending
 * device. The server never decrypts anything.
 */
export function isAcceptableE2eeBody(
  body: string,
  chatId: string,
  senderDeviceId: string,
): boolean {
  if (Buffer.byteLength(body, 'utf8') > MAX_E2EE_BODY_BYTES) return false;
  return (
    e2eeFailure(() => {
      const m = e2ee.parseMessage(body);
      return (
        e2ee.canonicalJson(m) === body &&
        m.ad.conversationId === chatId &&
        m.ad.senderDeviceId === senderDeviceId
      );
    }) === true
  );
}

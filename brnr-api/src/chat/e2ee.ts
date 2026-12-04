import { MAX_E2EE_BODY_BYTES } from '@brnr/contracts';
import { createE2ee, isE2eeError, type Bundle } from 'brnr-e2ee';

/** The server's brnr-e2ee instance: bundle shape checks and canonical message checks only. */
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
 * A published bundle: strict parse and key checks (SPEC §5.2), bound to the seat's device and
 * box key. The server can't vouch for it beyond that; only the invite's commitment does. Null on
 * any failure.
 */
export function parsedBundle(
  raw: unknown,
  seat: { participantId: string; boxPk: string },
): Bundle | null {
  return e2eeFailure(() => {
    const b = e2ee.parseBundle(raw);
    return b.deviceId === seat.participantId && b.boxPk === seat.boxPk
      ? b
      : null;
  });
}

/**
 * An E2EE message body is accepted only as the canonical JSON of a valid MessageV3 within
 * MAX_WIRE_BYTES (SPEC §12, §16 item 9), whose associated data names this chat, the sending device
 * and the other seat's device. With no other seat there is no recipient, and nothing is
 * accepted. The server never decrypts anything.
 */
export function isAcceptableE2eeBody(
  body: string,
  chatId: string,
  senderDeviceId: string,
  recipientDeviceId: string | null,
): boolean {
  if (recipientDeviceId === null) return false;
  if (Buffer.byteLength(body, 'utf8') > MAX_E2EE_BODY_BYTES) return false;
  return (
    e2eeFailure(() => {
      const m = e2ee.parseMessage(body);
      return (
        e2ee.canonicalJson(m) === body &&
        m.ad.conversationId === chatId &&
        m.ad.senderDeviceId === senderDeviceId &&
        m.ad.recipientDeviceId === recipientDeviceId
      );
    }) === true
  );
}

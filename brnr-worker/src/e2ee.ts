import { MAX_E2EE_BODY_BYTES } from "@brnr/contracts";
import { createE2ee, isE2eeError, type Bundle, type MessageV3 } from "brnr-e2ee";

/** Shape and canonical checks only. The server never decrypts anything. */
const e2ee = createE2ee();

function orNull<T>(fn: () => T): T | null {
  try {
    return fn();
  } catch (err) {
    if (isE2eeError(err)) return null;
    throw err;
  }
}

const utf8 = new TextEncoder();

/**
 * A send's body is accepted only as the canonical JSON of a valid MessageV3 within
 * MAX_WIRE_BYTES (brnr-e2ee SPEC §12, §16 item 9) whose associated data names this chat, the
 * sending seat and the other seat. Returns the message, or null.
 */
export function acceptableBody(
  body: string,
  code: string,
  sender: string,
  recipient: string,
): MessageV3 | null {
  if (utf8.encode(body).byteLength > MAX_E2EE_BODY_BYTES) return null;
  return orNull(() => {
    const m = e2ee.parseMessage(body);
    const ok =
      e2ee.canonicalJson(m) === body &&
      m.ad.conversationId === code &&
      m.ad.senderDeviceId === sender &&
      m.ad.recipientDeviceId === recipient;
    return ok ? m : null;
  });
}

/**
 * What the room stores for a message: its canonical JSON with `ad.conversationId` (the chat
 * code) removed, so storage never holds the code.
 */
export function strippedBody(m: MessageV3): string {
  const { conversationId: _code, ...ad } = m.ad;
  return e2ee.canonicalJson({ ...m, ad });
}

/**
 * The exact bytes that were sent, rebuilt from a stored body and the code the requester's own
 * frame carried. The sent body was canonical, so putting the field back and re-canonicalising
 * gives the same string.
 */
export function restoredBody(stored: string, code: string): string {
  const m = JSON.parse(stored) as { ad: Record<string, string> };
  return e2ee.canonicalJson({ ...m, ad: { ...m.ad, conversationId: code } });
}

/** A creator's bundle, strictly parsed and bound to the seat's device and box key, or null. */
export function seatBundle(raw: unknown, participantId: string, boxPk: string): Bundle | null {
  return orNull(() => {
    const b = e2ee.parseBundle(raw);
    return b.deviceId === participantId && b.boxPk === boxPk ? b : null;
  });
}

export function canonical(value: unknown): string {
  return e2ee.canonicalJson(value);
}

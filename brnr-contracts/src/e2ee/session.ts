/**
 * BRNR's caller-side brnr-e2ee flows, shared by web and mobile so they exist once: sending
 * (founding the chat's one session from the invite), receiving (accepting it), and safety
 * numbers. A message that fails to decrypt is dropped and has no other effect (SPEC §8).
 *
 * Every encrypt and decrypt goes through withSession (SPEC §16 item 2). The creator is the
 * responder and the joiner the initiator; only the joiner ever founds (§16 item 5). Error codes are
 * returned to the caller for local decisions only and must never be sent to the server (§16 item 8).
 */
import {
  isE2eeError,
  withSession,
  type AssociatedData,
  type Bundle,
  type DeviceIdentity,
  type E2ee,
  type E2eeErrorCode,
  type KeyStore,
  type MessageV3,
  type SafetyNumber,
} from "brnr-e2ee";

/** A hidden `{"_brnrControl":"<name>"}` message: never shown, never stored. */
export function isControlMessage(text: string): boolean {
  if (!text.startsWith('{"_brnrControl":')) return false;
  try {
    return typeof (JSON.parse(text) as { _brnrControl?: unknown })._brnrControl === "string";
  } catch {
    return false;
  }
}

/**
 * The control each side sends once: the joiner's founds the session, and the creator's ends the
 * joiner's pending phase as soon as it accepts (SPEC §8 consumer rule).
 */
export const CONTROL_CONNECT = '{"_brnrControl":"connect"}';

export type BrnrE2ee = Readonly<{
  e2ee: E2ee;
  store: KeyStore;
  self: DeviceIdentity;
}>;

/** What the joiner needs to found the session: the creator's bundle and the invite from the link. */
export type Founding = Readonly<{ bundle: Bundle; commitment: string; psk: string }>;

/** The AD for one message (SPEC §7.3). */
export function brnrAd(conversationId: string, senderDeviceId: string, recipientDeviceId: string): AssociatedData {
  return { conversationId, senderDeviceId, recipientDeviceId };
}

// ── UTF-8 (TextEncoder/TextDecoder where present; Hermes may lack TextDecoder) ──

export function utf8Encode(s: string): Uint8Array {
  if (typeof TextEncoder !== "undefined") return new TextEncoder().encode(s);
  const bin = unescape(encodeURIComponent(s));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/** Strict: returns null for invalid UTF-8. */
export function utf8DecodeStrict(b: Uint8Array): string | null {
  try {
    if (typeof TextDecoder !== "undefined") return new TextDecoder("utf-8", { fatal: true }).decode(b);
    let bin = "";
    for (const x of b) bin += String.fromCharCode(x);
    return decodeURIComponent(escape(bin));
  } catch {
    return null;
  }
}

// ── State ────────────────────────────────────────────────────────────────────

/**
 * The chat's stored session: none yet, a readable one, or one that no longer parses. A lost
 * session ends the chat on this device (SPEC §8); nothing re-founds it. Read-only.
 */
export async function sessionStatus(ctx: BrnrE2ee, conversationId: string): Promise<"none" | "ok" | "lost"> {
  const cur = await ctx.store.getSession(conversationId);
  if (cur === null) return "none";
  try {
    ctx.e2ee.parseState(cur.serialized);
    return "ok";
  } catch (err) {
    if (isE2eeError(err)) return "lost";
    throw err;
  }
}

// ── Receive ──────────────────────────────────────────────────────────────────

export type ReceiveResult =
  /**
   * `messageKey` lets the user disclose this message in a report. Keep it in memory only.
   * `accepted`: this message founded the session, so the creator now sends its connect control.
   */
  | Readonly<{ ok: true; text: string; control: boolean; messageKey: Uint8Array; accepted: boolean }>
  | Readonly<{ ok: false; code: E2eeErrorCode | "INVALID_UTF8" }>;

/**
 * Decrypts one message from `senderDeviceId` (the server-attested envelope field), accepting the
 * session when this device has none. A failure persists nothing: the message is dropped and the
 * session is unchanged (SPEC §8). A stored state that no longer parses is reported as
 * E2EE_INVALID_STATE without calling withSession.
 */
export async function receiveMessage(
  ctx: BrnrE2ee,
  conversationId: string,
  senderDeviceId: string,
  message: MessageV3,
): Promise<ReceiveResult> {
  const { e2ee, store, self } = ctx;
  if ((await sessionStatus(ctx, conversationId)) === "lost") return { ok: false, code: "E2EE_INVALID_STATE" };
  const expectedAd = brnrAd(conversationId, senderDeviceId, self.deviceId);
  return withSession<ReceiveResult>(e2ee, store, conversationId, async (state) => {
    try {
      let s = state;
      if (s === null) {
        // SPEC §6.4: the prekey is preloaded, and lookupPrekey is synchronous.
        const hs = message.handshake;
        const prekey = hs ? await store.getPrekey(hs.prekeyId) : undefined;
        s = e2ee.acceptSession({
          conversationId,
          self,
          message,
          lookupPrekey: (id) => (hs && id === hs.prekeyId ? prekey : undefined),
        });
      }
      const r = e2ee.decrypt({ state: s, message, expectedAd });
      const text = utf8DecodeStrict(r.plaintext);
      // The message was consumed either way, so the new state is persisted.
      const result: ReceiveResult =
        text === null
          ? { ok: false, code: "INVALID_UTF8" }
          : { ok: true, text, control: isControlMessage(text), messageKey: r.messageKey, accepted: state === null };
      return { state: r.state, result };
    } catch (err) {
      if (!isE2eeError(err)) throw err;
      return { state: null, result: { ok: false, code: err.code } };
    }
  });
}

// ── Send ─────────────────────────────────────────────────────────────────────

/**
 * Encrypts `text` on the chat's session. With no session, `found` founds it (the joiner only,
 * SPEC §6.3); without `found` this returns null. The state is persisted before the message is
 * returned (SPEC §10). The recipient is the session's peer.
 */
export async function sendText(
  ctx: BrnrE2ee,
  conversationId: string,
  text: string,
  found: Founding | null = null,
): Promise<MessageV3 | null> {
  const { e2ee, store, self } = ctx;
  const plaintext = utf8Encode(text);
  return withSession<MessageV3 | null>(e2ee, store, conversationId, async (state) => {
    let s = state;
    if (s === null) {
      if (found === null) return { state: null, result: null };
      s = e2ee.initiateSession({
        conversationId,
        self,
        peerBundle: found.bundle,
        commitment: found.commitment,
        psk: found.psk,
      });
    }
    const ad = brnrAd(conversationId, self.deviceId, e2ee.inspectSession(s).peerDeviceId);
    const r = e2ee.encrypt({ state: s, plaintext, ad });
    return { state: r.state, result: r.message };
  });
}

// ── Safety numbers (SPEC §11) ────────────────────────────────────────────────

/** The safety number of the chat's session, or null when there is none or it doesn't parse. Read-only. */
export async function sessionSafetyNumber(ctx: BrnrE2ee, conversationId: string): Promise<SafetyNumber | null> {
  const cur = await ctx.store.getSession(conversationId);
  if (cur === null) return null;
  try {
    return ctx.e2ee.safetyNumber(ctx.e2ee.parseState(cur.serialized));
  } catch (err) {
    if (isE2eeError(err)) return null;
    throw err;
  }
}

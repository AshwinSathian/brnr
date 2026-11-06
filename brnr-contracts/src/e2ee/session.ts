/**
 * BRNR's caller-side brnr-e2ee flows, shared by web and mobile so they exist once:
 * the SPEC §8.3 receive flow, sending, §8.4 recovery and refresh with the control
 * message, the §8.5 delete path and safety numbers.
 *
 * Every encrypt and decrypt goes through withSession (SPEC §19.3). The peer's box key
 * always comes from a pinned, verified bundle, never from the message (§19.4). Error
 * codes are returned to the caller for local decisions only and must never be sent to
 * the server (§19.10).
 */
import {
  E2eeError,
  withSession,
  type AssociatedData,
  type DeviceBundleV2,
  type DeviceIdentityKeyPair,
  type E2ee,
  type E2eeErrorCode,
  type KeyStore,
  type MessageV2,
  type SessionState,
  type SuiteId,
} from "brnr-e2ee";

/** BRNR keeps retired SPK private keys this long (plan §5.5: ≥ 24 h 30 min, use 48 h). */
export const SPK_RETENTION_MS = 48 * 60 * 60 * 1000;
/** SPK rotation period (plan §5.5). */
export const SPK_ROTATION_MS = 7 * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** A cached peer bundle older than this is not used to initiate: its SPK may be retired. */
export const BUNDLE_MAX_AGE_MS = 25 * 60 * 1000;

/** Control message sent after every re-initiation (SPEC §8.4). Never shown, never stored. */
export const CONTROL_SESSION_REFRESH = '{"_brnrControl":"session-refresh"}';

export function isControlMessage(text: string): boolean {
  return text === CONTROL_SESSION_REFRESH;
}

/** A KeyStore that can also delete a session and its tracker. The caller holds withLock. */
export interface BrnrKeyStore extends KeyStore {
  deleteSession(peerDeviceId: string, conversationId: string): Promise<void>;
}

/** A peer identity pinned from a bundle that passed verifyDeviceBundle (TOFU, OQ4). */
export type PinnedPeer = Readonly<{
  deviceId: string;
  signPk: string;
  boxPk: string;
  /** "blocked" after a key change until the user re-verifies; nothing is sent or accepted. */
  status: "ok" | "blocked";
}>;

/** The one peer identity pinned for a 1:1 chat, with the participant it was served for. */
/** `verifiedAt`: the person marked the safety numbers as matching (web, L4). */
export type ChatPin = PinnedPeer & Readonly<{ participantId: string; verifiedAt?: number }>;

/**
 * TOFU for a 1:1 chat: the first verified bundle is pinned. Any later bundle naming another
 * device or other keys (whatever participant the server says it belongs to) replaces the pin
 * as "blocked" until the user re-verifies. The bundle must already have passed
 * verifyDeviceBundle.
 */
export function nextChatPin(
  existing: ChatPin | null,
  participantId: string,
  bundle: Pick<DeviceBundleV2, "deviceId" | "deviceSignPk" | "deviceBoxPk">,
): { pin: ChatPin; keyChanged: boolean } {
  const same =
    existing !== null &&
    existing.deviceId === bundle.deviceId &&
    existing.signPk === bundle.deviceSignPk &&
    existing.boxPk === bundle.deviceBoxPk;
  if (same) return { pin: { ...existing, participantId }, keyChanged: false };
  return {
    pin: {
      participantId,
      deviceId: bundle.deviceId,
      signPk: bundle.deviceSignPk,
      boxPk: bundle.deviceBoxPk,
      status: existing === null ? "ok" : "blocked",
    },
    keyChanged: existing !== null,
  };
}

export type BrnrE2ee = Readonly<{
  e2ee: E2ee;
  store: BrnrKeyStore;
  self: DeviceIdentityKeyPair;
}>;

/** The AD for one message. Suite v2 also names the recipient device (SPEC §7.4). */
export function brnrAd(
  conversationId: string,
  senderDeviceId: string,
  recipientDeviceId: string,
  suite: SuiteId,
): AssociatedData {
  return suite === "x25519-xchacha20poly1305-sha256-v2"
    ? { conversationId, senderDeviceId, recipientDeviceId, suite, v: 2 }
    : { conversationId, senderDeviceId, suite, v: 2 };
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
    if (typeof TextDecoder !== "undefined")
      return new TextDecoder("utf-8", { fatal: true }).decode(b);
    let bin = "";
    for (const x of b) bin += String.fromCharCode(x);
    return decodeURIComponent(escape(bin));
  } catch {
    return null;
  }
}

// ── Receive (SPEC §8.3) ──────────────────────────────────────────────────────

export type ReceiveResult =
  /** `messageKey` lets the user disclose this message in a report (D14). Keep it in memory only. */
  | Readonly<{ ok: true; text: string; control: boolean; messageKey: Uint8Array }>
  | Readonly<{
      ok: false;
      code: E2eeErrorCode | "PEER_BLOCKED" | "INVALID_UTF8" | "UNREADABLE_STATE";
      /** True when the failure was recorded as a recovery signal (SPEC §8.4). */
      recovery: boolean;
    }>;

/**
 * Decrypts one message from `peer`, accepting a new session when the message founds one.
 * `live` is true while the peer is in the chat's roster (null-state recovery, SPEC §8.4).
 */
export async function receiveMessage(
  ctx: BrnrE2ee,
  conversationId: string,
  peer: PinnedPeer,
  message: MessageV2,
  live: boolean,
): Promise<ReceiveResult> {
  if (peer.status !== "ok") return { ok: false, code: "PEER_BLOCKED", recovery: false };
  const { e2ee, store, self } = ctx;
  const expectedAd = brnrAd(conversationId, peer.deviceId, self.deviceId, message.suite);

  const accept = async (existing: SessionState | null): Promise<SessionState> => {
    const h = message.handshake;
    const spk = h ? await store.getSpk(h.spkId) : undefined;
    const otp = h?.otpId !== undefined ? await store.getOtp(h.otpId) : undefined;
    const seen = h ? await store.hasAcceptedHandshake(h.spkId, e2ee.handshakeDigest(h)) : false;
    return e2ee.acceptSession({
      conversationId,
      self,
      // Pinned from a verified bundle, never from the message (SPEC §19.4, F-4).
      expectedPeerBoxPk: peer.boxPk,
      expectedPeerSignPk: peer.signPk,
      message,
      lookupSpk: (id) => (h && id === h.spkId ? spk : undefined),
      lookupOtp: (id) => (h && id === h.otpId ? otp : undefined),
      seenHandshake: () => seen,
      ...(existing ? { existing } : {}),
    });
  };

  try {
    return await withSession<ReceiveResult>(e2ee, store, peer.deviceId, conversationId, async (state, tracker) => {
      try {
        let r;
        if (state === null) {
          r = e2ee.decrypt({ state: await accept(null), message, expectedAd });
        } else {
          try {
            r = e2ee.decrypt({ state, message, expectedAd });
          } catch (err) {
            if (!(err instanceof E2eeError) || err.code !== "E2EE_SESSION_CONFLICT") throw err;
            r = e2ee.decrypt({ state: await accept(state), message, expectedAd });
          }
        }
        const t = tracker === null ? null : e2ee.onDecrypt(tracker, r);
        const text = utf8DecodeStrict(r.plaintext);
        // The message was consumed either way, so the new state is persisted.
        const result: ReceiveResult =
          text === null
            ? { ok: false, code: "INVALID_UTF8", recovery: false }
            : { ok: true, text, control: isControlMessage(text), messageKey: r.messageKey };
        return { state: r.state, tracker: t, result };
      } catch (err) {
        if (!(err instanceof E2eeError)) throw err;
        const reason =
          err.code === "E2EE_HANDSHAKE_REQUIRED" && (state !== null || live)
            ? "handshake-required"
            : err.code === "E2EE_DUPLICATE_MESSAGE" && err.details?.["reason"] === "evicted-session"
              ? "evicted-session"
              : null;
        if (reason !== null)
          return {
            state: null,
            tracker: e2ee.recordRecoverySignal(tracker, reason),
            result: { ok: false, code: err.code, recovery: true },
          };
        return { state: null, tracker: null, result: { ok: false, code: err.code, recovery: false } };
      }
    });
  } catch (err) {
    if (await deleteIfUnreadable(ctx, peer.deviceId, conversationId, err))
      return { ok: false, code: "UNREADABLE_STATE", recovery: false };
    throw err;
  }
}

/**
 * SPEC §19.13: if the stored state or tracker no longer parses, its pending lists are
 * unreadable; delete the session and tracker (the OTP expiry covers the rest).
 */
async function deleteIfUnreadable(
  ctx: BrnrE2ee,
  peerDeviceId: string,
  conversationId: string,
  err: unknown,
): Promise<boolean> {
  if (!(err instanceof E2eeError)) return false;
  if (err.code !== "E2EE_INVALID_STATE" && err.code !== "E2EE_UNSUPPORTED_VERSION") return false;
  const unreadable = await ctx.store.withLock(conversationId, async () => {
    const cur = await ctx.store.getSession(peerDeviceId, conversationId);
    if (!cur) return false;
    try {
      if (cur.serialized !== null) ctx.e2ee.parseState(cur.serialized);
      if (cur.tracker !== null) ctx.e2ee.parseTracker(cur.tracker);
      return false;
    } catch {
      return true;
    }
  });
  // The delete path flushes whatever pending lists are still readable (SPEC §19.6).
  if (unreadable) await deleteConversationSession(ctx.e2ee, ctx.store, peerDeviceId, conversationId);
  return unreadable;
}

// ── Send ─────────────────────────────────────────────────────────────────────

function bundleMatchesPin(b: DeviceBundleV2, peer: PinnedPeer): boolean {
  return b.deviceId === peer.deviceId && b.deviceSignPk === peer.signPk && b.deviceBoxPk === peer.boxPk;
}

/**
 * Encrypts `text` for `peer`, initiating a session when there is none. `takeBundle` returns
 * the peer's latest verified bundle (with its single-use OTP, if any) and must not hand the
 * same OTP out twice. Returns null when there is no session and no bundle yet. The state is
 * persisted before the message is returned (SPEC §19.2).
 */
export async function sendText(
  ctx: BrnrE2ee,
  conversationId: string,
  peer: PinnedPeer,
  text: string,
  takeBundle: () => DeviceBundleV2 | null,
): Promise<MessageV2 | null> {
  if (peer.status !== "ok") return null;
  const { e2ee, store, self } = ctx;
  const plaintext = utf8Encode(text);
  try {
    return await withSession<MessageV2 | null>(e2ee, store, peer.deviceId, conversationId, async (state) => {
      let s = state;
      if (s === null) {
        const bundle = takeBundle();
        if (bundle === null || !bundleMatchesPin(bundle, peer)) return { state: null, tracker: null, result: null };
        s = e2ee.initiateSession({ conversationId, self, peerBundle: bundle });
      }
      const ad = brnrAd(conversationId, self.deviceId, peer.deviceId, e2ee.inspectSession(s).suite);
      const r = e2ee.encrypt({ state: s, plaintext, ad });
      return { state: r.state, tracker: null, result: r.message };
    });
  } catch (err) {
    if (await deleteIfUnreadable(ctx, peer.deviceId, conversationId, err)) return null;
    throw err;
  }
}

// ── Recovery and refresh (SPEC §8.4) ─────────────────────────────────────────

export type MaintainOptions = Readonly<{
  /** The peer is in the chat's roster. */
  live: boolean;
  /** spkId of the peer's currently served bundle, if known. */
  servedSpkId: number | null;
  /** E2EE_SKIP_TOO_LARGE has been seen more than once in this conversation. */
  skipTooLargeRepeated: boolean;
  takeBundle: () => DeviceBundleV2 | null;
  now?: number;
}>;

export type MaintainResult = Readonly<{
  /** Control message to send now, on the new session. */
  control: MessageV2 | null;
  /** A re-initiation is due but there is no fresh bundle: request one and call again. */
  needBundle: boolean;
}>;

/**
 * Runs the recovery and refresh rules for one conversation. Call it after every recovery
 * signal, on a timer while the chat is open, and when a fresh peer bundle arrives.
 */
export async function maintainSession(
  ctx: BrnrE2ee,
  conversationId: string,
  peer: PinnedPeer,
  opts: MaintainOptions,
): Promise<MaintainResult> {
  if (peer.status !== "ok") return { control: null, needBundle: false };
  const { e2ee, store, self } = ctx;
  const now = opts.now ?? Date.now();
  const reinitiate = (state: SessionState | null, bundle: DeviceBundleV2) => {
    const s = e2ee.initiateSession({
      conversationId,
      self,
      peerBundle: bundle,
      ...(state ? { existing: state } : {}),
    });
    return e2ee.encrypt({
      state: s,
      plaintext: utf8Encode(CONTROL_SESSION_REFRESH),
      ad: brnrAd(conversationId, self.deviceId, peer.deviceId, e2ee.inspectSession(s).suite),
    });
  };
  const fresh = () => {
    const b = opts.takeBundle();
    return b !== null && bundleMatchesPin(b, peer) ? b : null;
  };

  try {
    return await withSession<MaintainResult>(e2ee, store, peer.deviceId, conversationId, async (state, tracker) => {
      // Recovery: the decision records the attempt, so it is persisted only with the re-initiation.
      if (tracker !== null) {
        const d = e2ee.recoveryDecision(tracker);
        if (d.due && (state !== null || opts.live)) {
          const bundle = fresh();
          if (bundle === null) return { state: null, tracker: null, result: { control: null, needBundle: true } };
          const r = reinitiate(state, bundle);
          return { state: r.state, tracker: d.tracker, result: { control: r.message, needBundle: false } };
        }
      }
      if (state === null) return { state: null, tracker: null, result: { control: null, needBundle: false } };

      // Refresh triggers.
      const info = e2ee.inspectSession(state);
      const active = info.sessions.find((x) => x.sid === info.activeSid);
      const pending = active?.pending ?? null;
      const stalePending = pending !== null && now - Date.parse(pending.createdAt) > SPK_RETENTION_MS - DAY_MS;
      const newerSpk =
        pending !== null &&
        active !== undefined &&
        opts.servedSpkId !== null &&
        opts.servedSpkId > pending.spkId &&
        now - Date.parse(active.createdAt) > SPK_RETENTION_MS;
      if (!stalePending && !newerSpk && !opts.skipTooLargeRepeated)
        return { state: null, tracker: null, result: { control: null, needBundle: false } };
      const rd = e2ee.refreshDecision(tracker);
      if (!rd.due) return { state: null, tracker: null, result: { control: null, needBundle: false } };
      const bundle = fresh();
      if (bundle === null) return { state: null, tracker: null, result: { control: null, needBundle: true } };
      const r = reinitiate(state, bundle);
      return { state: r.state, tracker: rd.tracker, result: { control: r.message, needBundle: false } };
    });
  } catch (err) {
    if (await deleteIfUnreadable(ctx, peer.deviceId, conversationId, err))
      return { control: null, needBundle: false };
    throw err;
  }
}

// ── Delete (SPEC §8.5, §19.6, §19.11) ────────────────────────────────────────

/**
 * Deletes one session and its tracker. Pending OTP deletions and replay records are flushed
 * first. Every BRNR path that deletes a session goes through here.
 */
export async function deleteConversationSession(
  e2ee: E2ee,
  store: BrnrKeyStore,
  peerDeviceId: string,
  conversationId: string,
): Promise<void> {
  await store.withLock(conversationId, async () => {
    const cur = await store.getSession(peerDeviceId, conversationId);
    if (cur === null) return;
    let info = null;
    try {
      info = cur.serialized === null ? null : e2ee.inspectSession(e2ee.parseState(cur.serialized));
    } catch {
      // Unreadable: nothing to flush (SPEC §19.13); the OTP expiry covers it.
    }
    if (info !== null && (info.pendingOtpDeletes.length > 0 || info.pendingReplayRecords.length > 0)) {
      await store.putSession(peerDeviceId, conversationId, null, cur.version, {
        deleteOtpIds: info.pendingOtpDeletes,
        acceptedHandshakes: info.pendingReplayRecords,
      });
      for (const id of info.pendingOtpDeletes) await store.deleteOtp(id);
    }
    await store.deleteSession(peerDeviceId, conversationId);
  });
}

// ── Safety numbers (plan §8 step 6a) ─────────────────────────────────────────

/** BRNR has no accounts: the device signPk stands in for accountSignPk, deviceId for stableId. */
export function brnrSafetyNumber(
  e2ee: E2ee,
  self: DeviceIdentityKeyPair,
  peer: Pick<PinnedPeer, "deviceId" | "signPk">,
): { digits: string; groups: string[]; number: ReturnType<E2ee["computeSafetyNumber"]> } {
  const n = e2ee.computeSafetyNumber({
    local: { accountSignPk: self.signPk, stableId: self.deviceId },
    remote: { accountSignPk: peer.signPk, stableId: peer.deviceId },
  });
  return { digits: n.digits, groups: n.groups, number: n };
}

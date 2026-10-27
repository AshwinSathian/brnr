import type {
  ChatEndedPayload,
  ChatId,
  ChatParticipantPayload,
  ChatTtlOption,
  ClientHelloAck,
  ClientHelloPayload,
  DeleteMessagePayload,
  MessageEnvelope,
  MessageSeenPayloadV1,
  NicknameUpdatedPayload,
  ParticipantId,
  ParticipantJoinedPayload,
  ParticipantLeftPayload,
  PrekeyBundleRequestPayload,
  PrekeyBundleResponsePayloadV2,
  PresencePayload,
  PublishedDeviceBundle,
  ReportCategory,
  ReportDisclosureItem,
  ReportResponseDto,
  SendMessageAck,
  SendMessagePayload,
  SetNicknamePayload,
  TypingPayload,
  UUID,
} from "@brnr/contracts";
import {
  ChatEvents,
  E2EE_PROTOCOL,
  MessageBodyType,
  NICKNAME_MAX_LEN,
  parseBrnrReactionBody,
  REPORT_MAX_MESSAGES,
} from "@brnr/contracts";
import type { MessageV2 } from "@brnr/e2ee";
import { useCallback, useEffect, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import { blockChat as blockChatApi, submitReport as submitReportApi } from "../api/chats";
import { expireToken, tokenForDevice } from "../api/client";
import {
  buildDisclosures,
  closeSeat,
  decryptIncoming,
  encryptOutgoing,
  forgetChat,
  getDeviceId,
  getPin,
  getSeat,
  helloBundle,
  maintain,
  markSeatClaimed,
  observePeerBundle,
  peerSafetyGroups,
  prekeyPublishPayloads,
  type SeatRecord,
} from "../crypto/e2ee";
import { isUnsent, mergeSync, type ChatMessage } from "../lib/messageMerge";
import { refusalFor, refusalForgetsChat, type Refusal } from "../lib/refusal";
import { canFlush, discardQueue, flushSerially, queueRefusal } from "../lib/sendQueue";

export type { ChatMessage } from "../lib/messageMerge";
/** @deprecated name kept for components; same type as ChatMessage. */
export type DecryptedMessage = ChatMessage;

/** Recovery and refresh are re-checked on this interval while connected (SPEC §8.4). */
const MAINTAIN_INTERVAL_MS = 60_000;
/** The server keeps a published bundle 30 min; republish well inside that. */
const REPUBLISH_INTERVAL_MS = 20 * 60_000;
/** Each bundle request pops one of the peer's OTPs, so requests are spaced out. */
const BUNDLE_REQUEST_MIN_GAP_MS = 15_000;
/** Delay before reconnecting after the server dropped us or a token couldn't be fetched. */
const RETRY_AFTER_DROP_MS = 5_000;
const HELLO_TIMEOUT_MS = 10_000;
const SEND_TIMEOUT_MS = 10_000;
const WIPE_TIMEOUT_MS = 8_000;
const TYPING_STOP_DEBOUNCE_MS = 1500;
/** After a CLIENT_OUTDATED reload, don't reload again for this long (no loops). */
const OUTDATED_RELOAD_GAP_MS = 60_000;

const WS_BASE = import.meta.env.VITE_WS_BASE_URL ?? import.meta.env.VITE_API_BASE_URL ?? "";

export type ConnectionStatus = "disconnected" | "connecting" | "connected" | "error";

export type Peer = Readonly<{ participantId: ParticipantId; online: boolean; state: "active" | "left" }>;

export type ReportPreviewItem = Readonly<{ envelopeId: string; mine: boolean; plaintext: string; sentAt: string }>;

export type ChatSessionState = {
  /** "connected" only once a hello was acked ok on the current socket (P-A8). */
  status: ConnectionStatus;
  messages: ChatMessage[];
  selfId: ParticipantId | null;
  peer: Peer | null;
  /** Set when the contact claims the other seat while this tab is open. */
  peerJoinedAt: number | null;
  peerSafetyGroups: string[] | null;
  reactions: Map<string, string[]>;
  isPeerTyping: boolean;
  peerSeenMessageId: string | null;
  chatTtl: ChatTtlOption | null;
  /** Epoch ms (D6). */
  chatEndsAt: number | null;
  myNickname: string | null;
  peerNickname: string | null;
  /** Why this tab can't be in the chat; the page shows ChatRefusal. */
  refusal: Refusal | null;
  /** A refreshed BRNR is loading (CLIENT_OUTDATED). */
  outdated: boolean;
  lastErrorCode: string | null;
};

const hiddenIdsKey = (chatId: ChatId) => `brnr.web.hidden.${chatId}`;

function readHiddenIds(chatId: ChatId): Set<string> {
  try {
    return new Set(JSON.parse(sessionStorage.getItem(hiddenIdsKey(chatId)) ?? "[]") as string[]);
  } catch {
    return new Set();
  }
}

function writeHiddenIds(chatId: ChatId, ids: Set<string>): void {
  try {
    sessionStorage.setItem(hiddenIdsKey(chatId), JSON.stringify([...ids].slice(-500)));
  } catch {
    // private browsing: the ids are only kept in memory
  }
}

/**
 * Holds the exclusive Web Lock for this chat's seat (B1), or null if another tab has it.
 * `onLost` runs if another tab steals it.
 */
function acquireSeatLock(chatId: ChatId, steal: boolean, onLost: () => void): Promise<(() => void) | null> {
  if (typeof navigator === "undefined" || !navigator.locks?.request) return Promise.resolve(() => undefined);
  return new Promise((resolve) => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((r) => (release = r));
    navigator.locks
      .request(`brnr-seat:${chatId}`, steal ? { steal: true } : { ifAvailable: true }, async (lock) => {
        if (!lock) return resolve(null);
        resolve(release);
        await held;
      })
      .catch((err: unknown) => {
        // A steal by another tab rejects our request with AbortError.
        if (err instanceof DOMException && err.name === "AbortError") onLost();
      });
  });
}

/** CLIENT_OUTDATED: fetch the new service worker and reload once (F2). */
function reloadIntoNewVersion(): void {
  try {
    const last = Number(sessionStorage.getItem("brnr.web.outdatedAt") ?? 0);
    if (Date.now() - last < OUTDATED_RELOAD_GAP_MS) return;
    sessionStorage.setItem("brnr.web.outdatedAt", String(Date.now()));
  } catch {
    return;
  }
  const sw = navigator.serviceWorker;
  sw?.addEventListener("controllerchange", () => window.location.reload());
  void sw?.getRegistration().then((r) => {
    void r?.update().then(() => r.waiting?.postMessage({ type: "SKIP_WAITING" }));
  });
  setTimeout(() => window.location.reload(), 4_000);
}

const initialState = (): ChatSessionState => ({
  status: "connecting",
  messages: [],
  selfId: null,
  peer: null,
  peerJoinedAt: null,
  peerSafetyGroups: null,
  reactions: new Map(),
  isPeerTyping: false,
  peerSeenMessageId: null,
  chatTtl: null,
  chatEndsAt: null,
  myNickname: null,
  peerNickname: null,
  refusal: null,
  outdated: false,
  lastErrorCode: null,
});

export function useChatSession(chatId: ChatId | null) {
  const [state, setState] = useState<ChatSessionState>(initialState);
  /** Bumped by takeOver(): reconnect, stealing the seat lock from the other tab. */
  const [steal, setSteal] = useState(0);

  const socketRef = useRef<Socket | null>(null);
  /** A hello was acked ok on the current socket: only then may anything else be emitted. */
  const readyRef = useRef(false);
  /** Refused, ended or moved: nothing reconnects. */
  const stoppedRef = useRef(false);
  const seatRef = useRef<SeatRecord | null>(null);
  const selfIdRef = useRef<ParticipantId | null>(null);
  const peerRef = useRef<Peer | null>(null);
  const messagesRef = useRef<ChatMessage[]>([]);
  /** serverNow − Date.now() from the last ack, for expiry timers. */
  const skewRef = useRef(0);
  const typingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isTypingRef = useRef(false);
  /** Decrypted text and its disclosure material, in memory only, keyed sender|messageId. */
  const plaintextRef = useRef(new Map<string, { text: string; message?: MessageV2; messageKey?: Uint8Array }>());
  /** E2EE envelopes waiting for a verified, unblocked pin of their sender. */
  const pendingRef = useRef(new Map<string, MessageEnvelope>());
  /** Incoming envelopes are decrypted one at a time, in arrival order. */
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());
  const maintainRef = useRef<Promise<unknown>>(Promise.resolve());
  const flushingRef = useRef(false);
  const flushAgainRef = useRef(false);
  /** Room events that arrive before the hello ack; applied after its sync (P-A5 race). */
  const earlyRef = useRef<Array<() => void>>([]);
  /** Ends the chat in this tab; set by the connection effect. */
  const stopRef = useRef<(r: Refusal) => void>(() => undefined);
  const skipTooLargeRef = useRef(0);
  /** Messages never shown (control messages, reactions): a resync must not bring them back. */
  const hiddenIdsRef = useRef(new Set<string>());
  const lastBundleRequestRef = useRef(new Map<string, number>());

  const cacheKey = (m: Pick<MessageEnvelope, "senderDeviceId" | "messageId">) => `${m.senderDeviceId}|${m.messageId}`;

  /** setState that keeps messagesRef in step, for the async send paths. */
  const update = useCallback((fn: (s: ChatSessionState) => ChatSessionState) => {
    setState((s) => {
      const next = fn(s);
      messagesRef.current = next.messages;
      return next;
    });
  }, []);

  const setMessages = useCallback(
    (fn: (ms: ChatMessage[]) => ChatMessage[]) => update((s) => ({ ...s, messages: fn(s.messages) })),
    [update],
  );

  const hide = useCallback(
    (messageId: string) => {
      hiddenIdsRef.current.add(messageId);
      if (chatId) writeHiddenIds(chatId, hiddenIdsRef.current);
    },
    [chatId],
  );

  const emitReady = useCallback(<T>(event: string, payload: T) => {
    const socket = socketRef.current;
    if (!socket?.connected || !readyRef.current) return false;
    socket.emit(event, payload);
    return true;
  }, []);

  const requestPeerBundle = useCallback(
    (target: ParticipantId) => {
      const self = selfIdRef.current;
      if (!chatId || !self) return;
      const now = Date.now();
      if (now - (lastBundleRequestRef.current.get(target) ?? 0) < BUNDLE_REQUEST_MIN_GAP_MS) return;
      const req: PrekeyBundleRequestPayload = { v: 1, chatId, requesterParticipantId: self, targetParticipantId: target };
      if (emitReady(ChatEvents.PrekeyBundleRequest, req)) lastBundleRequestRef.current.set(target, now);
    },
    [chatId, emitReady],
  );

  const publishPrekeys = useCallback(async (): Promise<void> => {
    const self = selfIdRef.current;
    if (!chatId || !self || !readyRef.current) return;
    const p = await prekeyPublishPayloads(chatId, self);
    emitReady(ChatEvents.PrekeyBundlePublish, p.bundle);
    if (p.otps) emitReady(ChatEvents.OneTimePrekeysPublish, p.otps);
  }, [chatId, emitReady]);

  /** Sends a body nobody sees (control message, reaction) and hides its echo after a resync. */
  const sendHidden = useCallback(
    async (body: string): Promise<void> => {
      const socket = socketRef.current;
      if (!chatId || !socket?.connected || !readyRef.current) return;
      const payload: SendMessagePayload = { chatId, bodyType: MessageBodyType.E2EE, body };
      const ack = (await socket
        .timeout(SEND_TIMEOUT_MS)
        .emitWithAck(ChatEvents.SendMessage, payload)
        .catch(() => null)) as SendMessageAck | null;
      if (ack?.ok) hide(ack.messageId);
    },
    [chatId, hide],
  );

  const runMaintain = useCallback((): Promise<unknown> => {
    const next = maintainRef.current.then(async () => {
      const peer = peerRef.current;
      if (!chatId || !peer || peer.state !== "active" || !readyRef.current) return;
      const r = await maintain(chatId, true, skipTooLargeRef.current > 1);
      if (r.needBundle) requestPeerBundle(peer.participantId);
      if (r.control) {
        skipTooLargeRef.current = 0;
        await sendHidden(r.control);
      }
    });
    maintainRef.current = next.catch(() => undefined);
    return next;
  }, [chatId, requestPeerBundle, sendHidden]);

  /** What the UI shows for an envelope, or null for nothing (control messages). */
  const decryptEnvelope = useCallback(
    async (envelope: MessageEnvelope): Promise<ChatMessage | null> => {
      if (!chatId || envelope.bodyType !== MessageBodyType.E2EE) return null;
      // Own messages are never decrypted: their plaintext is the copy we sent.
      if (envelope.senderDeviceId === selfIdRef.current) {
        const text = plaintextRef.current.get(cacheKey(envelope))?.text ?? null;
        return { ...envelope, plaintext: text, ...(text === null ? { unreadable: true } : {}) };
      }
      const cached = plaintextRef.current.get(cacheKey(envelope));
      if (cached) return { ...envelope, plaintext: cached.text };
      const outcome = await decryptIncoming(
        chatId,
        envelope.senderDeviceId,
        envelope.body,
        peerRef.current?.state === "active",
      );
      if (outcome.kind === "control") return null;
      if (outcome.kind === "text") {
        pendingRef.current.delete(envelope.messageId);
        plaintextRef.current.set(cacheKey(envelope), {
          text: outcome.text,
          message: outcome.message,
          messageKey: outcome.messageKey,
        });
        return { ...envelope, plaintext: outcome.text };
      }
      if (outcome.kind === "pending") {
        pendingRef.current.set(envelope.messageId, envelope);
        if (peerRef.current) requestPeerBundle(peerRef.current.participantId);
        return { ...envelope, plaintext: null };
      }
      if (outcome.skipTooLarge) skipTooLargeRef.current += 1;
      if (outcome.recovery || outcome.skipTooLarge) void runMaintain();
      return { ...envelope, plaintext: null, unreadable: true };
    },
    [chatId, requestPeerBundle, runMaintain],
  );

  /** Shows a decrypted message: reactions go to the reaction map, everything else the list. */
  const applyMessage = useCallback(
    (envelope: MessageEnvelope, dm: ChatMessage | null) => {
      const reaction = dm?.plaintext ? parseBrnrReactionBody(dm.plaintext) : null;
      if (dm === null || reaction !== null) {
        hide(envelope.messageId);
        update((s) => {
          const messages = s.messages.filter((m) => m.messageId !== envelope.messageId);
          if (!reaction) return { ...s, messages };
          const { emoji, targetMessageId } = reaction._brnrReaction;
          const reactions = new Map(s.reactions);
          reactions.set(targetMessageId, [...(reactions.get(targetMessageId) ?? []), emoji]);
          return { ...s, messages, reactions };
        });
        return;
      }
      setMessages((ms) => {
        const i = ms.findIndex((m) => m.messageId === dm.messageId && m.senderDeviceId === dm.senderDeviceId);
        if (i < 0) return [...ms, dm];
        const next = [...ms];
        const plaintext = dm.plaintext ?? ms[i].plaintext;
        next[i] = { ...ms[i], ...dm, plaintext, unreadable: plaintext === null ? (dm.unreadable ?? ms[i].unreadable) : undefined };
        return next;
      });
    },
    [hide, setMessages, update],
  );

  const processEnvelope = useCallback(
    (envelope: MessageEnvelope): Promise<void> => {
      const next = queueRef.current.then(async () => {
        if (hiddenIdsRef.current.has(envelope.messageId)) return;
        applyMessage(envelope, await decryptEnvelope(envelope));
      });
      queueRef.current = next.catch(() => undefined);
      return next;
    },
    [applyMessage, decryptEnvelope],
  );

  const retryPending = useCallback(() => {
    const waiting = [...pendingRef.current.values()];
    pendingRef.current.clear();
    for (const env of waiting) void processEnvelope(env);
  }, [processEnvelope]);

  /**
   * Encrypts and sends one message, waiting for the server's ack. False when it can't go yet
   * (no session: it goes back to the queue) or failed (marked Not sent).
   */
  const sendOne = useCallback(
    async (cmid: string): Promise<boolean> => {
      const socket = socketRef.current;
      const msg = messagesRef.current.find((m) => m.clientMessageId === cmid && isUnsent(m));
      if (!chatId || !msg || msg.plaintext === null || !socket?.connected || !readyRef.current) return false;
      const patch = (p: Partial<ChatMessage>) =>
        setMessages((ms) => ms.map((m) => (m.clientMessageId === cmid && isUnsent(m) ? { ...m, ...p } : m)));
      patch({ queued: false, pending: true, sendFailed: false });
      const body = await encryptOutgoing(chatId, msg.plaintext);
      if (body === null) {
        patch({ queued: true, pending: false });
        if (peerRef.current) requestPeerBundle(peerRef.current.participantId);
        return false;
      }
      const payload: SendMessagePayload = {
        chatId,
        clientMessageId: cmid,
        bodyType: MessageBodyType.E2EE,
        body,
        ...(msg.burnAfterReading ? { burnAfterReading: true } : {}),
      };
      const ack = (await socket
        .timeout(SEND_TIMEOUT_MS)
        .emitWithAck(ChatEvents.SendMessage, payload)
        .catch(() => null)) as SendMessageAck | null;
      if (!ack?.ok) {
        patch({ pending: false, sendFailed: true });
        // The chat ended under us: a fresh hello learns how, and shows it.
        if (ack?.code === "CHAT_ENDED") socket.disconnect().connect();
        if (ack?.code === "RATE_LIMITED") setState((s) => ({ ...s, lastErrorCode: "RATE_LIMITED" }));
        return false;
      }
      skewRef.current = ack.serverNow - Date.now();
      plaintextRef.current.set(`${msg.senderDeviceId}|${ack.messageId}`, { text: msg.plaintext });
      patch({
        messageId: ack.messageId,
        createdAt: ack.createdAt,
        expiresAt: ack.expiresAt,
        pending: false,
        queued: false,
        sendFailed: false,
      });
      return true;
    },
    [chatId, requestPeerBundle, setMessages],
  );

  /** Sends queued messages in order, one at a time, once the contact's pin is ok (D8). */
  const flushQueue = useCallback(async (): Promise<void> => {
    if (!chatId || !readyRef.current) return;
    // A flush is running: it picks up whatever was queued meanwhile before it stops.
    if (flushingRef.current) {
      flushAgainRef.current = true;
      return;
    }
    flushingRef.current = true;
    try {
      do {
        flushAgainRef.current = false;
        if (!canFlush(await getPin(chatId))) return;
        const queued = messagesRef.current.filter((m) => m.queued).map((m) => m.clientMessageId!);
        const { failed } = await flushSerially(queued, sendOne);
        if (failed) return;
      } while (flushAgainRef.current && readyRef.current);
    } finally {
      flushingRef.current = false;
    }
  }, [chatId, sendOne]);

  /** D9: the contact's keys changed. The chat ends for this browser. */
  const endForIdentityChange = useCallback(async () => {
    if (!chatId) return;
    stoppedRef.current = true;
    await closeSeat(chatId);
    update((s) => ({ ...s, messages: discardQueue(s.messages), refusal: { kind: "identity" }, status: "disconnected" }));
    socketRef.current?.disconnect();
  }, [chatId, update]);

  // ── Connection ─────────────────────────────────────────────────────────────

  useEffect(() => {
    if (!chatId) return;
    let cancelled = false;
    let releaseLock: (() => void) | null = null;
    readyRef.current = false;
    stoppedRef.current = false;
    plaintextRef.current = new Map();
    pendingRef.current = new Map();
    hiddenIdsRef.current = readHiddenIds(chatId);
    skipTooLargeRef.current = 0;
    messagesRef.current = [];
    setState(initialState());

    stopRef.current = (r) => stop(r);
    const stop = (refusal: Refusal | null, extra: Partial<ChatSessionState> = {}) => {
      stoppedRef.current = true;
      readyRef.current = false;
      socketRef.current?.disconnect();
      // Another tab may now show the real refusal instead of "open in another tab".
      releaseLock?.();
      releaseLock = null;
      setState((s) => ({ ...s, ...extra, refusal: refusal ?? s.refusal, status: "disconnected" }));
    };

    void (async () => {
      const seat = await getSeat(chatId);
      if (cancelled) return;
      if (!seat) return stop({ kind: "not_seated" });
      if (seat.closed) return stop({ kind: "identity" });
      seatRef.current = seat;

      releaseLock = await acquireSeatLock(chatId, steal > 0, () => stop({ kind: "moved" }));
      if (cancelled) return releaseLock?.();
      if (!releaseLock) return stop({ kind: "other_tab" });

      const selfId = await getDeviceId(chatId);
      const bundle: PublishedDeviceBundle = await helloBundle(chatId);
      if (cancelled) return;
      selfIdRef.current = selfId;
      setState((s) => ({ ...s, selfId }));

      const socket = io(`${WS_BASE}/chat`, {
        path: "/socket.io",
        transports: ["websocket"],
        reconnection: true,
        // Never give up: a phone can be offline for minutes (#1, P-A7).
        reconnectionAttempts: Infinity,
        reconnectionDelay: 1000,
        reconnectionDelayMax: 30_000,
      });
      socketRef.current = socket;

      /** The server dropped us, or a token or hello failed: try again later, not at once. */
      const revive = () =>
        setTimeout(() => {
          if (!cancelled && !stoppedRef.current && !socket.active) socket.connect();
        }, RETRY_AFTER_DROP_MS);

      const hello = async (connectionId: string | undefined, retried: { auth?: boolean; device?: boolean }) => {
        const current = seatRef.current!;
        const intent = current.claimed ? "rejoin" : "claim";
        let token: string;
        try {
          token = await tokenForDevice(selfId, { reregister: retried.device });
        } catch {
          if (cancelled || socket.id !== connectionId) return;
          // Can't get a token (offline, API down). A client-side disconnect stops
          // Socket.IO's own retries, so schedule one.
          socket.disconnect();
          setState((s) => ({ ...s, status: "error" }));
          revive();
          return;
        }
        if (cancelled) return;
        if (!socket.connected || socket.id !== connectionId) return void revive();
        const payload: ClientHelloPayload = {
          accessToken: token,
          chatId,
          intent,
          seatSecret: current.secret,
          e2eeProtocol: E2EE_PROTOCOL,
          e2eeDeviceBundle: bundle,
        };
        const ack = (await socket
          .timeout(HELLO_TIMEOUT_MS)
          .emitWithAck(ChatEvents.ClientHello, payload)
          .catch(() => null)) as ClientHelloAck | null;
        if (cancelled) return;
        // Dropped by the server mid-hello: socket.id is gone, so retry later rather than stall.
        if (socket.id !== connectionId) {
          if (!stoppedRef.current && !socket.connected) revive();
          return;
        }
        if (!ack) {
          socket.disconnect();
          return void revive();
        }
        if (!ack.ok) {
          if (ack.code === "UNAUTHENTICATED" && !retried.auth) {
            expireToken(token);
            return hello(connectionId, { ...retried, auth: true });
          }
          if (ack.code === "DEVICE_NOT_REGISTERED" && !retried.device)
            return hello(connectionId, { ...retried, device: true });
          if (ack.code === "CLIENT_OUTDATED") {
            stop(null, { outdated: true });
            return reloadIntoNewVersion();
          }
          const refusal = refusalFor(ack, selfId);
          if (refusal) {
            if (refusalForgetsChat(refusal, intent)) await forgetChat(chatId);
            return stop(refusal);
          }
          setState((s) => ({ ...s, lastErrorCode: ack.code, status: "error" }));
          socket.disconnect();
          return void revive();
        }

        skewRef.current = ack.sync.serverNow - Date.now();
        if (!current.claimed || current.chatEndsAt !== ack.chatEndsAt) {
          await markSeatClaimed(chatId, ack.chatEndsAt);
          seatRef.current = (await getSeat(chatId)) ?? { ...current, claimed: true };
        }
        if (cancelled || socket.id !== connectionId) return;
        // Ready only now: room events until here waited in earlyRef (P-A5 race).
        readyRef.current = true;
        const peerP = ack.roster.find((p) => p.participantId !== selfId);
        const peer: Peer | null = peerP ? { participantId: peerP.participantId, online: peerP.online, state: peerP.state } : null;
        peerRef.current = peer;
        const visible = ack.sync.messages.filter((m) => !hiddenIdsRef.current.has(m.messageId));
        const early = earlyRef.current.splice(0);
        update((s) => ({
          ...s,
          status: "connected",
          lastErrorCode: null,
          chatTtl: ack.chatTtl,
          chatEndsAt: ack.chatEndsAt,
          peer,
          myNickname: ack.self.nickname ?? null,
          peerNickname: peerP?.nickname ?? null,
          messages: mergeSync(s.messages, { ids: ack.sync.ids, messages: visible }, selfId, (e) =>
            plaintextRef.current.get(cacheKey(e))?.text ?? null,
          ),
        }));
        for (const m of visible) if (m.senderDeviceId !== selfId) void processEnvelope(m);
        // Messages and deletes that raced the ack win over the older sync.
        for (const apply of early) apply();
        void publishPrekeys();
        if (peer?.state === "active") requestPeerBundle(peer.participantId);
        void flushQueue();
      };

      // Every (re)connect sends its own hello with a token that is valid now (#1).
      socket.on("connect", () => {
        earlyRef.current = [];
        void hello(socket.id, {});
      });

      socket.on(ChatEvents.PrekeyBundleResponse, (payload: PrekeyBundleResponsePayloadV2) => {
        if (payload.v !== 2 || !payload.found || !payload.bundle) return;
        if (payload.chatId !== chatId || payload.requesterParticipantId !== selfId) return;
        void (async () => {
          const r = await observePeerBundle(chatId, payload.targetParticipantId, payload.bundle);
          // A tampered or invalid bundle is never pinned or used.
          if (cancelled || !r.verified) return;
          if (r.blocked) return endForIdentityChange();
          const groups = await peerSafetyGroups(chatId);
          setState((s) => ({ ...s, peerSafetyGroups: groups }));
          retryPending();
          void runMaintain();
          void flushQueue();
        })();
      });

      // The server relays a bundle request when it holds no bundle for us: publish one.
      socket.on(ChatEvents.PrekeyBundleRequest, (req: PrekeyBundleRequestPayload) => {
        if (req.chatId === chatId && req.targetParticipantId === selfId) void publishPrekeys();
      });

      /** Before the hello ack, room events wait so its sync can't undo them. */
      const afterAck = (apply: () => void) => (readyRef.current ? apply() : void earlyRef.current.push(apply));

      socket.on(ChatEvents.MessageCreated, (envelope: MessageEnvelope) =>
        afterAck(() => void processEnvelope(envelope)),
      );

      socket.on(ChatEvents.MessageDeleted, ({ messageId }: { messageId: UUID }) => afterAck(() => {
        pendingRef.current.delete(messageId);
        // Our view-once message, opened by the contact: say so instead of vanishing (D13).
        setMessages((ms) =>
          ms.flatMap((m) =>
            m.messageId !== messageId ? [m] : m.senderDeviceId === selfId && m.burnAfterReading ? [{ ...m, burned: true }] : [],
          ),
        );
      }));

      socket.on(ChatEvents.ParticipantJoined, (payload: ParticipantJoinedPayload) => afterAck(() => {
        const p: ChatParticipantPayload = payload.participant;
        peerRef.current = { participantId: p.participantId, online: true, state: p.state };
        setState((s) => ({ ...s, peer: peerRef.current, peerJoinedAt: Date.now(), peerNickname: p.nickname ?? null }));
        void publishPrekeys();
        requestPeerBundle(p.participantId);
      }));

      socket.on(ChatEvents.Presence, (p: PresencePayload) => afterAck(() => {
        const peer = peerRef.current;
        if (!peer || peer.participantId !== p.participantId) return;
        peerRef.current = { ...peer, online: p.online };
        setState((s) => ({ ...s, peer: peerRef.current, ...(p.online ? {} : { isPeerTyping: false }) }));
      }));

      socket.on(ChatEvents.ParticipantLeft, (p: ParticipantLeftPayload) => afterAck(() => {
        const peer = peerRef.current;
        if (!peer || peer.participantId !== p.participantId) return;
        peerRef.current = { ...peer, online: false, state: "left" };
        setState((s) => ({ ...s, peer: peerRef.current, isPeerTyping: false }));
      }));

      socket.on(ChatEvents.Ended, (p: ChatEndedPayload) => {
        plaintextRef.current.clear();
        pendingRef.current.clear();
        const by = p.by ? (p.by === selfId ? "you" : "contact") : null;
        stop({ kind: "ended", reason: p.reason, by }, { messages: [] });
      });

      socket.on(ChatEvents.SeatMoved, () => stop({ kind: "moved" }));

      socket.on(ChatEvents.NicknameUpdated, (payload: NicknameUpdatedPayload) => {
        if (payload.participantId === selfId) setState((s) => ({ ...s, myNickname: payload.nickname || null }));
        else if (payload.participantId === peerRef.current?.participantId)
          setState((s) => ({ ...s, peerNickname: payload.nickname || null }));
      });

      socket.on(ChatEvents.TypingStart, () => setState((s) => ({ ...s, isPeerTyping: true })));
      socket.on(ChatEvents.TypingStop, () => setState((s) => ({ ...s, isPeerTyping: false })));
      socket.on(ChatEvents.MessageSeen, (payload: MessageSeenPayloadV1) =>
        setState((s) => ({ ...s, peerSeenMessageId: payload.messageId })),
      );

      socket.on(ChatEvents.Error, (payload: { code?: string } | undefined) => {
        const code = payload?.code ?? null;
        if (code && code !== "NOT_READY") setState((s) => ({ ...s, lastErrorCode: code }));
      });

      socket.on("disconnect", () => {
        readyRef.current = false;
        setState((s) => ({ ...s, status: stoppedRef.current ? s.status : "disconnected", isPeerTyping: false }));
      });

      socket.on("connect_error", () => setState((s) => ({ ...s, status: "error" })));
    })().catch(() => {
      if (!cancelled) setState((s) => ({ ...s, status: "error" }));
    });

    // Socket.IO stops retrying after a server-side disconnect and backs off up to 30 s
    // otherwise; coming back online or to the tab retries now.
    const wake = () => {
      const socket = socketRef.current;
      if (cancelled || !socket || socket.connected || stoppedRef.current) return;
      if (document.visibilityState === "hidden") return;
      // connect() alone is a no-op while a backoff timer is pending.
      socket.disconnect().connect();
    };
    window.addEventListener("online", wake);
    document.addEventListener("visibilitychange", wake);

    const maintainTimer = setInterval(() => void runMaintain(), MAINTAIN_INTERVAL_MS);
    const republishTimer = setInterval(() => void publishPrekeys(), REPUBLISH_INTERVAL_MS);

    return () => {
      cancelled = true;
      readyRef.current = false;
      clearInterval(maintainTimer);
      clearInterval(republishTimer);
      window.removeEventListener("online", wake);
      document.removeEventListener("visibilitychange", wake);
      socketRef.current?.disconnect();
      socketRef.current = null;
      releaseLock?.();
      if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    };
    // processEnvelope etc. are stable per chatId.
  }, [chatId, steal, endForIdentityChange, flushQueue, processEnvelope, publishPrekeys, requestPeerBundle, retryPending, runMaintain, setMessages, update]);

  // Messages leave the screen when they expire on the server (D6), on server time.
  useEffect(() => {
    const due = state.messages
      .filter((m) => !isUnsent(m) && m.expiresAt)
      .map((m) => Date.parse(m.expiresAt) - skewRef.current);
    if (due.length === 0) return;
    const wait = Math.max(0, Math.min(...due) - Date.now());
    const t = setTimeout(
      () => setMessages((ms) => ms.filter((m) => isUnsent(m) || !m.expiresAt || Date.parse(m.expiresAt) - skewRef.current > Date.now())),
      Math.min(wait, 2 ** 31 - 1),
    );
    return () => clearTimeout(t);
  }, [state.messages, setMessages]);

  // Every chat ends at chatEndsAt (D6), on server time, whether or not anyone reconnects.
  useEffect(() => {
    if (!state.chatEndsAt || state.refusal) return;
    const wait = state.chatEndsAt - skewRef.current - Date.now();
    const t = setTimeout(
      () => stopRef.current({ kind: "ended", reason: "expired", by: null }),
      Math.max(0, Math.min(wait, 2 ** 31 - 1)),
    );
    return () => clearTimeout(t);
  }, [state.chatEndsAt, state.refusal]);

  // A queue dies with the tab (D8), so leaving asks first.
  const hasQueue = state.messages.some((m) => m.queued);
  useEffect(() => {
    if (!hasQueue) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [hasQueue]);

  // ── Actions ────────────────────────────────────────────────────────────────

  /**
   * Shows the message at once. It sends now when the contact's keys are ready, and waits in
   * the queue otherwise (D8): before they join, while offline, or until keys arrive.
   */
  const sendMessage = useCallback(
    (text: string, opts?: { burnAfterReading?: boolean }): void => {
      const selfId = selfIdRef.current;
      if (!chatId || !selfId) return;
      const cmid = crypto.randomUUID() as UUID;
      const now = new Date(Date.now() + skewRef.current).toISOString();
      const viewOnce = Boolean(opts?.burnAfterReading);
      void (async () => {
        const pinOk = canFlush(await getPin(chatId));
        const sendNow = readyRef.current && pinOk && !messagesRef.current.some((m) => m.queued);
        const refused = sendNow ? null : queueRefusal(messagesRef.current, viewOnce);
        const msg: ChatMessage = {
          messageId: cmid,
          chatId,
          senderDeviceId: selfId,
          createdAt: now,
          expiresAt: "",
          bodyType: MessageBodyType.E2EE,
          body: "",
          clientMessageId: cmid,
          plaintext: text,
          ...(viewOnce ? { burnAfterReading: true } : {}),
          ...(sendNow ? { pending: true } : refused ? { sendFailed: true, failReason: refused } : { queued: true }),
        };
        setMessages((ms) => [...ms, msg]);
        if (sendNow) {
          if (!(await sendOne(cmid))) void flushQueue();
        } else if (!refused) void flushQueue();
      })();
    },
    [chatId, flushQueue, sendOne, setMessages],
  );

  /** A Not sent message goes back to the end of the queue, under the queue's rules (D8). */
  const retryMessage = useCallback(
    (cmid: string): void => {
      setMessages((ms) => {
        const m = ms.find((x) => x.clientMessageId === cmid && x.sendFailed);
        if (!m) return ms;
        const live = readyRef.current && peerRef.current?.state === "active";
        const refused = live ? null : queueRefusal(ms, Boolean(m.burnAfterReading));
        const rest = ms.filter((x) => x !== m);
        if (refused) return [...rest, { ...m, failReason: refused }];
        return [...rest, { ...m, sendFailed: false, failReason: undefined, queued: true }];
      });
      setTimeout(() => void flushQueue(), 0);
    },
    [flushQueue, setMessages],
  );

  const sendReaction = useCallback(
    (emoji: string, targetMessageId: string): void => {
      if (!chatId) return;
      void (async () => {
        const body = await encryptOutgoing(chatId, JSON.stringify({ _brnrReaction: { emoji, targetMessageId } }));
        if (body === null) return;
        await sendHidden(body);
        update((s) => {
          const reactions = new Map(s.reactions);
          reactions.set(targetMessageId, [...(reactions.get(targetMessageId) ?? []), emoji]);
          return { ...s, reactions };
        });
      })();
    },
    [chatId, sendHidden, update],
  );

  /** Delete for both (sent messages), or just drop an unsent one. */
  const deleteMessage = useCallback(
    (messageId: string): void => {
      if (!chatId) return;
      const m = messagesRef.current.find((x) => x.messageId === messageId);
      if (m && !isUnsent(m)) {
        const payload: DeleteMessagePayload = { chatId, messageId };
        if (!emitReady(ChatEvents.DeleteMessage, payload)) return;
      }
      setMessages((ms) => ms.filter((x) => x.messageId !== messageId));
    },
    [chatId, emitReady, setMessages],
  );

  /** Resolves true once the server confirms: its ack, or the room's Ended event (D11). */
  const panicWipe = useCallback(async (): Promise<boolean> => {
    const socket = socketRef.current;
    if (!chatId || !socket?.connected || !readyRef.current) return false;
    let onEnded: (p: ChatEndedPayload) => void = () => undefined;
    const ok = await new Promise<boolean>((resolve) => {
      onEnded = (p) => resolve(p.reason === "wiped");
      socket.once(ChatEvents.Ended, onEnded);
      socket
        .timeout(WIPE_TIMEOUT_MS)
        .emitWithAck(ChatEvents.PanicWipe, { chatId })
        .then((r: { ok?: boolean } | undefined) => resolve(r?.ok === true), () => resolve(false));
    });
    socket.off(ChatEvents.Ended, onEnded);
    if (!ok) return false;
    plaintextRef.current.clear();
    await forgetChat(chatId);
    stoppedRef.current = true;
    update((s) => ({ ...s, messages: [], refusal: { kind: "ended", reason: "wiped", by: "you" }, status: "disconnected" }));
    return true;
  }, [chatId, update]);

  /** Leaves for good (D2, D22): acked by the server, then everything local is deleted. */
  const leaveChat = useCallback(async (): Promise<boolean> => {
    const socket = socketRef.current;
    if (!chatId || !socket?.connected || !readyRef.current) return false;
    const r = (await socket
      .timeout(WIPE_TIMEOUT_MS)
      .emitWithAck(ChatEvents.Leave, { chatId })
      .catch(() => null)) as { ok?: boolean } | null;
    if (!r?.ok) return false;
    stoppedRef.current = true;
    await forgetChat(chatId);
    return true;
  }, [chatId]);

  const blockCurrentChat = useCallback(async (): Promise<void> => {
    const seat = seatRef.current;
    if (!chatId || !seat) return;
    await blockChatApi(chatId, seat.secret);
    stoppedRef.current = true;
    socketRef.current?.disconnect();
    await forgetChat(chatId);
    update((s) => ({ ...s, messages: [], refusal: { kind: "ended", reason: "frozen", by: "you" }, status: "disconnected" }));
  }, [chatId, update]);

  /**
   * Messages a report can include, oldest first, at most 20: the contact's messages this tab
   * decrypted, which carry a disclosure the server can verify (D14). With `upTo`, the list
   * ends at that message.
   */
  const getReportableMessages = useCallback(
    (upTo?: string): ReportPreviewItem[] => {
      const selfId = selfIdRef.current;
      let list = state.messages.filter(
        (m) =>
          !isUnsent(m) &&
          m.senderDeviceId !== selfId &&
          plaintextRef.current.get(cacheKey(m))?.messageKey !== undefined,
      );
      if (upTo) {
        const end = list.findIndex((m) => m.messageId === upTo);
        if (end < 0) return [];
        list = list.slice(0, end + 1);
      }
      return list.slice(-REPORT_MAX_MESSAGES).map((m) => ({
        envelopeId: m.messageId,
        mine: m.senderDeviceId === selfId,
        plaintext: m.plaintext!,
        sentAt: m.createdAt,
      }));
    },
    [state.messages],
  );

  const sendReport = useCallback(
    (category: ReportCategory, items: ReportPreviewItem[], note?: string): Promise<ReportResponseDto> => {
      const seat = seatRef.current;
      if (!chatId || !seat) return Promise.reject(new Error("NO_ACTIVE_CHAT"));
      const disclosed: ReportDisclosureItem[] = buildDisclosures(
        items.flatMap((i) => {
          const sender = i.mine ? selfIdRef.current : peerRef.current?.participantId;
          const c = sender ? plaintextRef.current.get(`${sender}|${i.envelopeId}`) : undefined;
          return c?.message && c.messageKey
            ? [{ envelopeId: i.envelopeId, message: c.message, messageKey: c.messageKey, plaintext: c.text }]
            : [];
        }),
      );
      if (disclosed.length === 0) return Promise.reject(new Error("NOTHING_TO_REPORT"));
      return submitReportApi(chatId, seat.secret, category, disclosed, note);
    },
    [chatId],
  );

  const retryConnection = useCallback((): void => {
    const socket = socketRef.current;
    if (!socket || socket.connected || stoppedRef.current) return;
    socket.disconnect().connect(); // skip any pending backoff
    setState((s) => ({ ...s, status: "connecting" }));
  }, []);

  /** "Use it here": take this chat's seat from the other tab. */
  const takeOver = useCallback(() => setSteal((n) => n + 1), []);

  const typingStop = useCallback((): void => {
    const self = selfIdRef.current;
    if (!isTypingRef.current) return;
    isTypingRef.current = false;
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    typingTimerRef.current = null;
    if (chatId && self) emitReady<TypingPayload>(ChatEvents.TypingStop, { chatId, participantId: self });
  }, [chatId, emitReady]);

  const typingStart = useCallback((): void => {
    const self = selfIdRef.current;
    if (!chatId || !self || !readyRef.current) return;
    if (!isTypingRef.current) {
      isTypingRef.current = true;
      emitReady<TypingPayload>(ChatEvents.TypingStart, { chatId, participantId: self });
    }
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    typingTimerRef.current = setTimeout(typingStop, TYPING_STOP_DEBOUNCE_MS);
  }, [chatId, emitReady, typingStop]);

  const sendReadReceipt = useCallback(
    (messageId: string): void => {
      if (!chatId) return;
      emitReady<MessageSeenPayloadV1>(ChatEvents.MessageSeen, { chatId, messageId, seenAt: new Date().toISOString() });
    },
    [chatId, emitReady],
  );

  /** View once: the recipient's BRNR deletes it on the server, and here. */
  const burnMessage = useCallback(
    (messageId: string): void => {
      if (!chatId) return;
      emitReady(ChatEvents.MessageBurn, { chatId, messageId });
      setMessages((ms) => ms.filter((m) => m.messageId !== messageId));
    },
    [chatId, emitReady, setMessages],
  );

  /** Chat-scoped nickname, kept by the server with the seat; "" clears it. */
  const setNickname = useCallback(
    (nickname: string): void => {
      const self = selfIdRef.current;
      if (!chatId || !self) return;
      const trimmed = nickname.trim().slice(0, NICKNAME_MAX_LEN);
      setState((s) => ({ ...s, myNickname: trimmed || null }));
      emitReady<SetNicknamePayload>(ChatEvents.SetNickname, { chatId, participantId: self, nickname: trimmed });
    },
    [chatId, emitReady],
  );

  return {
    state,
    sendMessage,
    retryMessage,
    sendReaction,
    deleteMessage,
    panicWipe,
    leaveChat,
    blockCurrentChat,
    retryConnection,
    takeOver,
    typingStart,
    typingStop,
    sendReadReceipt,
    burnMessage,
    getReportableMessages,
    sendReport,
    setNickname,
  };
}

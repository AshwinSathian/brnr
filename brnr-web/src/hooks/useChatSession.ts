import type {
  BlockChatRequestDto,
  ChatId,
  ChatTtlOption,
  ClientHelloPayload,
  DeleteMessagePayload,
  MessageEnvelope,
  MessageSeenPayloadV1,
  NicknameUpdatedPayload,
  PanicWipePayload,
  ParticipantId,
  PrekeyBundleRequestPayload,
  PrekeyBundleResponsePayloadV2,
  PublishedDeviceBundle,
  ReportBundleRequestDto,
  ReportBundleResponseDto,
  ReportCategory,
  ReportedMessageDto,
  SendMessagePayload,
  ServerHelloPayload,
  SetNicknamePayload,
  SyncPayload,
  TypingPayload,
  UUID,
} from "@brnr/contracts";
import {
  ChatEvents,
  DevicePlatform,
  E2EE_PROTOCOL,
  MessageBodyType,
  NICKNAME_MAX_LEN,
  parseBrnrReactionBody,
  REPORT_MAX_MESSAGES,
  REPORT_WINDOW_MS,
} from "@brnr/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import { blockChat as blockChatApi, submitReport as submitReportApi } from "../api/chats";
import { getFreshAccessToken } from "../api/client";
import { blockChatCodeLocally, isChatCodeBlocked } from "../state/blockedChats";
import {
  acknowledgePeerIdentityChange as acknowledgePeerIdentityChangeInStore,
  decryptIncoming,
  dropPeersNotInRoster,
  dropSessionsOfClosedChats,
  encryptOutgoing,
  forgetChat,
  getDeviceId,
  getIdentityConfidence,
  holdChat,
  isPeerBlocked,
  maintain,
  observePeerBundle,
  peerSafetyGroups,
  helloBundle,
  prekeyPublishPayloads,
  type IdentityConfidence,
} from "../crypto/e2ee";

/** Recovery and refresh are re-checked on this interval while connected (SPEC §8.4). */
const MAINTAIN_INTERVAL_MS = 60_000;
/** The server keeps a published bundle 30 min; republish well inside that. */
const REPUBLISH_INTERVAL_MS = 20 * 60_000;
/** Each bundle request pops one of the peer's OTPs, so requests are spaced out. */
const BUNDLE_REQUEST_MIN_GAP_MS = 15_000;

type WebIdentity = Readonly<{ deviceId: string }>;

const WS_BASE =
  import.meta.env.VITE_WS_BASE_URL ??
  import.meta.env.VITE_API_BASE_URL ??
  "";

type ConnectionStatus = "disconnected" | "connecting" | "connected" | "error";

// Chat-scoped nickname, persisted in sessionStorage: it must not outlive the
// chat's own ephemeral, per-tab lifetime.
function nicknameStorageKey(chatId: ChatId): string {
  return `brnr.web.nickname.${chatId}`;
}

function readStoredNickname(chatId: ChatId): string | null {
  try {
    return sessionStorage.getItem(nicknameStorageKey(chatId));
  } catch {
    return null;
  }
}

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

function writeStoredNickname(chatId: ChatId, nickname: string): void {
  try {
    if (nickname) sessionStorage.setItem(nicknameStorageKey(chatId), nickname);
    else sessionStorage.removeItem(nicknameStorageKey(chatId));
  } catch {
    // private browsing — nickname just won't survive a same-tab reconnect.
  }
}

export type DecryptedMessage = MessageEnvelope & {
  plaintext: string | null;
  burned?: boolean;
  sendFailed?: boolean;
  pending?: boolean;
};

export type ChatSessionState = {
  status: ConnectionStatus;
  messages: DecryptedMessage[];
  identity: WebIdentity | null;
  participantId: ParticipantId | null;
  isPeerTyping: boolean;
  peerSeenMessageId: string | null;
  participantJoinedAt: number | null;
  chatWiped: boolean;
  /**
   * True once this chat's rendezvous has been frozen by a block — either
   * this device blocked it, or the peer did (learned via ChatEvents.Error
   * "CHAT_FROZEN"), or a reconnect attempt hit an already-frozen chat.
   */
  chatFrozen: boolean;
  /** Safety number groups for the pinned peer (12 × 5 digits), when known. */
  peerSafetyGroups: string[] | null;
  reactions: Map<string, string[]>;
  /** The chat's message timer, from the server hello (or our own pick, as creator). */
  chatTtl: ChatTtlOption | null;
  /** D4: timestamp of last event from peer */
  lastPeerActivity: number;
  /** D4: true when peer was active in the last 30s */
  peerActiveRecently: boolean;
  /** P6: last error code from server */
  lastErrorCode: string | null;
  /**
   * True when the peer's pinned identity key changed and hasn't been
   * explicitly re-verified yet (OQ4). Sending is refused at the crypto
   * layer while this is true — see acknowledgePeerIdentityChange().
   */
  peerIdentityBlocked: boolean;
  /**
   * Whether this session's device identity was recognized from a prior
   * visit, freshly minted, or IndexedDB is unusable in this browser context.
   * Null until getOrCreateIdentity() resolves.
   */
  identityConfidence: IdentityConfidence | null;
  /** Chat-scoped nickname the local user set for themselves in this chat, if any. */
  myNickname: string | null;
  /** Chat-scoped nickname the peer set for themselves in this chat, if any. */
  peerNickname: string | null;
};

const TYPING_STOP_DEBOUNCE_MS = 1500;

/** Delay before reconnecting after the server dropped us or a token couldn't be fetched. */
const RETRY_AFTER_DROP_MS = 5_000;

export function useChatSession(
  chatId: ChatId | null,
  opts?: { chatTtl?: ChatTtlOption },
) {
  const [state, setState] = useState<ChatSessionState>({
    status: "disconnected",
    messages: [],
    identity: null,
    participantId: null,
    isPeerTyping: false,
    peerSeenMessageId: null,
    participantJoinedAt: null,
    chatWiped: false,
    chatFrozen: false,
    peerSafetyGroups: null,
    reactions: new Map(),
    chatTtl: opts?.chatTtl ?? null,
    lastPeerActivity: 0,
    peerActiveRecently: false,
    lastErrorCode: null,
    peerIdentityBlocked: false,
    identityConfidence: null,
    myNickname: null,
    peerNickname: null,
  });

  const socketRef = useRef<Socket | null>(null);
  /** Wiped or blocked: nothing should reconnect. */
  const endedRef = useRef(false);
  const peerParticipantIdRef = useRef<ParticipantId | null>(null);
  const identityRef = useRef<WebIdentity | null>(null);
  const participantIdRef = useRef<ParticipantId | null>(null);
  const typingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isTypingRef = useRef(false);
  /**
   * Decrypted (or own sent) plaintext, in memory only, so a re-sync never re-decrypts. Keyed
   * by sender device and messageId: both come from the server, so a cached text is only ever
   * shown again for the same sender (never re-attributed by a reused messageId).
   */
  const plaintextRef = useRef<Map<string, string>>(new Map());
  const cacheKey = (m: Pick<MessageEnvelope, "senderDeviceId" | "messageId">) => `${m.senderDeviceId}|${m.messageId}`;
  /** E2EE envelopes waiting for a verified, unblocked pin of their sender. */
  const pendingRef = useRef<Map<string, MessageEnvelope>>(new Map());
  /** Incoming envelopes are decrypted one at a time, in arrival order. */
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());
  const maintainRef = useRef<Promise<unknown>>(Promise.resolve());
  const skipTooLargeRef = useRef(0);
  /** clientMessageIds of our own control messages, so their echo is never shown. */
  const controlIdsRef = useRef<Set<string>>(new Set());
  /**
   * Messages never shown (control messages, reactions): a re-sync must not bring them back.
   * Kept in sessionStorage per chat, so a reload of the tab keeps them hidden too.
   */
  const hiddenIdsRef = useRef<Set<string>>(new Set());
  const hide = useCallback(
    (messageId: string) => {
      hiddenIdsRef.current.add(messageId);
      if (chatId) writeHiddenIds(chatId, hiddenIdsRef.current);
    },
    [chatId],
  );
  const lastBundleRequestRef = useRef<Map<string, number>>(new Map());

  const requestPeerBundle = useCallback(
    (targetParticipantId: string) => {
      const socket = socketRef.current;
      const participantId = participantIdRef.current;
      if (!socket?.connected || !chatId || !participantId) return;
      const now = Date.now();
      if (now - (lastBundleRequestRef.current.get(targetParticipantId) ?? 0) < BUNDLE_REQUEST_MIN_GAP_MS) return;
      lastBundleRequestRef.current.set(targetParticipantId, now);
      const req: PrekeyBundleRequestPayload = {
        v: 1,
        chatId,
        requesterParticipantId: participantId,
        targetParticipantId: targetParticipantId as ParticipantId,
      };
      socket.emit(ChatEvents.PrekeyBundleRequest, req);
    },
    [chatId],
  );

  /** Rotates/tops up prekeys as needed and publishes the bundle and any new OTPs. */
  const publishPrekeys = useCallback(async (): Promise<void> => {
    const socket = socketRef.current;
    const participantId = participantIdRef.current;
    if (!socket?.connected || !chatId || !participantId) return;
    const p = await prekeyPublishPayloads(chatId, participantId);
    socket.emit(ChatEvents.PrekeyBundlePublish, p.bundle);
    if (p.otps) socket.emit(ChatEvents.OneTimePrekeysPublish, p.otps);
  }, [chatId]);

  /**
   * Sends a session-refresh control message (SPEC §8.4). It looks like any short message to the
   * server (no burn flag); the receiver drops it and our own echo is never shown.
   */
  const emitControl = useCallback(
    (body: string) => {
      const socket = socketRef.current;
      if (!socket?.connected || !chatId) return;
      const clientMessageId = crypto.randomUUID() as UUID;
      controlIdsRef.current.add(clientMessageId);
      const payload: SendMessagePayload = {
        chatId,
        clientMessageId,
        createdAt: new Date().toISOString(),
        bodyType: MessageBodyType.E2EE,
        body,
      };
      socket.emit(ChatEvents.SendMessage, payload);
    },
    [chatId],
  );

  /** Recovery and refresh for the current peer, one run at a time. */
  const runMaintain = useCallback((): Promise<unknown> => {
    const next = maintainRef.current.then(async () => {
      const peer = peerParticipantIdRef.current;
      if (!chatId || !peer || !socketRef.current?.connected) return;
      const r = await maintain(chatId, true, skipTooLargeRef.current > 1);
      if (r.needBundle) requestPeerBundle(peer);
      if (r.control) {
        skipTooLargeRef.current = 0;
        emitControl(r.control);
      }
    });
    maintainRef.current = next.catch(() => undefined);
    return next;
  }, [chatId, emitControl, requestPeerBundle]);

  /**
   * Turns an envelope into what the UI shows, or null when nothing is shown (control
   * messages). Own messages are never decrypted: their plaintext is the optimistic copy.
   */
  const decryptEnvelope = useCallback(
    async (envelope: MessageEnvelope): Promise<DecryptedMessage | null> => {
      const identity = identityRef.current;
      if (!identity || !chatId) return { ...envelope, plaintext: null };
      // BRNR v2 is E2EE only: a plaintext envelope cannot be authenticated, so it is not shown.
      if (envelope.bodyType === MessageBodyType.Plaintext) return null;
      if (envelope.bodyType !== MessageBodyType.E2EE) return { ...envelope, plaintext: null };
      if (envelope.senderDeviceId === identity.deviceId) {
        if (envelope.clientMessageId && controlIdsRef.current.has(envelope.clientMessageId)) return null;
        return { ...envelope, plaintext: plaintextRef.current.get(cacheKey(envelope)) ?? null };
      }
      const cached = plaintextRef.current.get(cacheKey(envelope));
      if (cached !== undefined) return { ...envelope, plaintext: cached };

      const outcome = await decryptIncoming(
        chatId,
        envelope.senderDeviceId,
        envelope.body,
        (pid) => pid === peerParticipantIdRef.current,
      );
      if (outcome.kind === "control") return null;
      if (outcome.kind === "text") {
        pendingRef.current.delete(envelope.messageId);
        plaintextRef.current.set(cacheKey(envelope), outcome.text);
        return { ...envelope, plaintext: outcome.text };
      }
      if (outcome.kind === "pending") {
        pendingRef.current.set(envelope.messageId, envelope);
        if (peerParticipantIdRef.current) requestPeerBundle(peerParticipantIdRef.current);
        return { ...envelope, plaintext: null };
      }
      if (outcome.skipTooLarge) skipTooLargeRef.current += 1;
      if (outcome.recovery || outcome.skipTooLarge) void runMaintain();
      return { ...envelope, plaintext: null };
    },
    [chatId, requestPeerBundle, runMaintain],
  );

  /** Shows a decrypted message: reactions update the reaction map, everything else the list. */
  const applyMessage = useCallback((envelope: MessageEnvelope, dm: DecryptedMessage | null) => {
    if (dm === null) {
      hide(envelope.messageId);
      setState((s) => ({ ...s, messages: s.messages.filter((m) => m.messageId !== envelope.messageId) }));
      return;
    }
    if (dm.plaintext !== null) {
      const reaction = parseBrnrReactionBody(dm.plaintext);
      if (reaction !== null) {
        const { emoji, targetMessageId } = reaction._brnrReaction;
        setState((s) => {
          const next = new Map(s.reactions);
          next.set(targetMessageId, [...(next.get(targetMessageId) ?? []), emoji]);
          hide(dm.messageId);
          return { ...s, reactions: next, messages: s.messages.filter((m) => m.messageId !== dm.messageId) };
        });
        return;
      }
    }
    setState((s) => {
      const own = identityRef.current?.deviceId;
      // Replace the same row (same sender), or our optimistic copy when the server echoes it.
      const idx = s.messages.findIndex(
        (m) =>
          m.senderDeviceId === dm.senderDeviceId &&
          (m.messageId === dm.messageId ||
            (dm.senderDeviceId === own && !!m.clientMessageId && m.clientMessageId === dm.clientMessageId)),
      );
      if (idx >= 0) {
        const prev = s.messages[idx];
        const next = [...s.messages];
        next[idx] = { ...dm, plaintext: dm.plaintext ?? prev.plaintext, pending: false };
        if (dm.plaintext === null && prev.plaintext !== null) plaintextRef.current.set(cacheKey(dm), prev.plaintext);
        return { ...s, messages: next };
      }
      return { ...s, messages: [...s.messages, dm] };
    });
  }, [hide]);

  /** Queues an envelope for decryption, preserving arrival order. */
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

  useEffect(() => {
    if (!chatId) return;
    let cancelled = false;
    const releaseChat = holdChat(chatId);
    plaintextRef.current = new Map();
    pendingRef.current = new Map();
    controlIdsRef.current = new Set();
    hiddenIdsRef.current = readHiddenIds(chatId);
    skipTooLargeRef.current = 0;

    void (async () => {
      // A code this browser blocked stays closed, even when opened from a link.
      if (await isChatCodeBlocked(chatId)) {
        if (!cancelled) setState((s) => ({ ...s, chatFrozen: true, status: "disconnected" }));
        return;
      }
      const deviceId = await getDeviceId();
      if (cancelled) return;
      const confidence = await getIdentityConfidence();
      // Startup ephemerality (plan §8.4): sessions of chats no open tab holds are deleted.
      await dropSessionsOfClosedChats(chatId);
      if (cancelled) return;

      const identity: WebIdentity = { deviceId };
      identityRef.current = identity;
      const participantId = deviceId as ParticipantId;
      participantIdRef.current = participantId;
      // OTPs are published after ServerHello, never consumed by the hello itself.
      const helloBundleValue: PublishedDeviceBundle = await helloBundle();
      if (cancelled) return;

      setState((s) => ({
        ...s,
        identity,
        participantId,
        status: "connecting",
        identityConfidence: confidence,
        myNickname: readStoredNickname(chatId),
      }));

      const socket = io(`${WS_BASE}/chat`, {
        path: "/socket.io",
        transports: ["websocket"],
        reconnection: true,
        // Never give up: a phone can be offline for minutes (#1, P-A7).
        reconnectionAttempts: Infinity,
        reconnectionDelay: 1000,
        reconnectionDelayMax: 30_000,
      });
      if (cancelled) {
        socket.disconnect();
        return;
      }
      socketRef.current = socket;

      const sendHello = (accessToken: string) => {
        const payload: ClientHelloPayload = {
          accessToken,
          deviceId,
          chatId,
          participantId,
          e2eeProtocol: E2EE_PROTOCOL,
          e2eeDeviceBundle: helloBundleValue,
          ...(opts?.chatTtl ? { chatTtl: opts.chatTtl } : {}),
        };
        socket.emit(ChatEvents.ClientHello, payload);
      };

      // Every (re)connect gets a token that is valid now, never the one this
      // effect started with: access tokens last 15 minutes (#1).
      socket.on("connect", () => {
        // A reconnect while the token was pending makes a new connection; it
        // sends its own hello, so this one must not.
        const connectionId = socket.id;
        // If a slow token outlived this connection and the server dropped it
        // (hello timeout, rate limit), Socket.IO won't retry on its own. Wait
        // first: retrying at once loops connect → refresh → drop as fast as
        // the network allows when the server keeps refusing.
        const revive = () => {
          setTimeout(() => {
            if (!cancelled && !endedRef.current && !socket.active) socket.connect();
          }, RETRY_AFTER_DROP_MS);
        };
        getFreshAccessToken().then(
          (token) => {
            if (cancelled) return;
            if (socket.connected && socket.id === connectionId) sendHello(token);
            else revive();
          },
          // Can't get a token (offline, API down). A client-side disconnect
          // stops Socket.IO's own retries, so schedule one; online/visible
          // events and Try again can still come sooner.
          () => {
            if (cancelled) return;
            if (socket.id !== connectionId) return revive();
            socket.disconnect();
            setState((s) => ({ ...s, status: "error" }));
            setTimeout(() => {
              if (!cancelled && !endedRef.current && !socket.connected) socket.connect();
            }, RETRY_AFTER_DROP_MS);
          },
        );
      });

      socket.on(ChatEvents.ServerHello, (payload: ServerHelloPayload) => {
        setState((s) => ({ ...s, status: "connected", chatTtl: payload.chatTtl ?? s.chatTtl }));
        void publishPrekeys();

        const peer = payload.roster.find((p) => p.participantId !== participantId);
        // The server-attested roster names the peer; the message body never does.
        peerParticipantIdRef.current = peer?.participantId ?? null;
        setState((s) => ({ ...s, peerNickname: peer?.nickname ?? null }));

        const sync = payload.sync as SyncPayload;
        void (async () => {
          // Sessions with peers who left the roster are deleted (plan §8.4).
          await dropPeersNotInRoster(
            chatId,
            payload.roster.map((p) => p.participantId),
          );
          if (cancelled) return;
          if (peer) requestPeerBundle(peer.participantId);
          setState((s) => ({
            ...s,
            messages: sync.messages.map((m) => ({
              ...m,
              plaintext: plaintextRef.current.get(cacheKey(m)) ?? null,
            })).filter((m) => m.bodyType === MessageBodyType.E2EE && !hiddenIdsRef.current.has(m.messageId)),
          }));
          for (const m of sync.messages) void processEnvelope(m);
        })();

        // A rejoin's fresh roster entry never carries a nickname the server
        // doesn't already know about locally — re-emitting here is what
        // covers the case where the participant's prior roster entry
        // expired/was purged. Idempotent and cheap otherwise.
        const storedNickname = readStoredNickname(chatId);
        if (storedNickname) {
          const nicknamePayload: SetNicknamePayload = {
            chatId,
            participantId,
            nickname: storedNickname,
          };
          socket.emit(ChatEvents.SetNickname, nicknamePayload);
        }
      });

      socket.on(ChatEvents.PrekeyBundleResponse, (payload: PrekeyBundleResponsePayloadV2) => {
        if (payload.v !== 2 || !payload.found || !payload.bundle) return;
        if (payload.chatId !== chatId || payload.requesterParticipantId !== participantId) return;
        const targetParticipantId = payload.targetParticipantId;
        void (async () => {
          const result = await observePeerBundle(chatId, targetParticipantId, payload.bundle);
          // A tampered or invalid bundle is never pinned or used.
          if (cancelled || !result.verified) return;
          peerParticipantIdRef.current = targetParticipantId;
          const groups = await peerSafetyGroups(chatId);
          setState((s) => ({ ...s, peerSafetyGroups: groups, peerIdentityBlocked: result.blocked }));
          if (!result.blocked) {
            retryPending();
            void runMaintain();
          }
        })();
      });

      // The server relays a bundle request when it holds no bundle for us: publish one.
      socket.on(ChatEvents.PrekeyBundleRequest, (req: PrekeyBundleRequestPayload) => {
        if (req.chatId === chatId && req.targetParticipantId === participantId) void publishPrekeys();
      });

      socket.on(ChatEvents.MessageCreated, (envelope: MessageEnvelope) => {
        if (envelope.senderDeviceId !== deviceId) {
          const now = Date.now();
          setState((s) => ({ ...s, lastPeerActivity: now, peerActiveRecently: true }));
        }
        void processEnvelope(envelope);
      });

      socket.on(
        ChatEvents.MessageDeleted,
        ({ messageId }: { messageId: UUID }) => {
          pendingRef.current.delete(messageId);
          setState((s) => ({
            ...s,
            messages: s.messages.filter((m) => m.messageId !== messageId),
          }));
        },
      );

      socket.on(ChatEvents.ChatWiped, () => {
        plaintextRef.current.clear();
        pendingRef.current.clear();
        // Server-sent: sessions go, the pin stays (a fake wipe must not reset TOFU).
        void forgetChat(chatId, { dropPin: false });
        setState((s) => ({ ...s, messages: [], chatWiped: true }));
      });

      socket.on(ChatEvents.ParticipantJoined, (payload) => {
        const joinedAt = payload?.participant?.joinedAt ?? Date.now();
        setState((s) => ({ ...s, participantJoinedAt: joinedAt }));
        // Re-publish our bundle (and top up OTPs) so the new joiner can find us.
        void publishPrekeys();
        if (payload?.participant?.participantId) {
          peerParticipantIdRef.current = payload.participant.participantId;
          requestPeerBundle(payload.participant.participantId);
          if (payload.participant.nickname) {
            setState((s) => ({ ...s, peerNickname: payload.participant.nickname ?? null }));
          }
        }
      });

      socket.on(
        ChatEvents.NicknameUpdated,
        (payload: NicknameUpdatedPayload) => {
          if (payload.participantId === participantIdRef.current) {
            setState((s) => ({ ...s, myNickname: payload.nickname || null }));
          } else if (payload.participantId === peerParticipantIdRef.current) {
            setState((s) => ({ ...s, peerNickname: payload.nickname || null }));
          }
        },
      );

      // Typing + D4 peer activity tracking
      socket.on(ChatEvents.TypingStart, () => {
        const now = Date.now();
        setState((s) => ({ ...s, isPeerTyping: true, lastPeerActivity: now, peerActiveRecently: true }));
      });

      socket.on(ChatEvents.TypingStop, () => {
        setState((s) => ({ ...s, isPeerTyping: false }));
      });

      // Read receipts (relayed server → client) — also count as peer activity (D4)
      socket.on("chat:message_seen", (payload: MessageSeenPayloadV1) => {
        const now = Date.now();
        setState((s) => ({ ...s, peerSeenMessageId: payload.messageId, lastPeerActivity: now, peerActiveRecently: true }));
      });

      socket.on(ChatEvents.Error, (payload: { code?: string } | undefined) => {
        const code = payload?.code ?? null;
        if (code === "CHAT_FROZEN") {
          // Either the peer blocked this chat, or a (re)join hit a code
          // that was already frozen — same terminal state either way, no
          // abrupt navigation-away, mirrors chatWiped's "state flag → UI"
          // pattern rather than the generic connection-error path.
          void forgetChat(chatId, { dropPin: false });
          setState((s) => ({ ...s, chatFrozen: true, status: "disconnected" }));
          return;
        }
        // A per-request error (rate limit, nonce reuse…) on a live socket is not a lost connection.
        const live = socket.connected;
        setState((s) => ({ ...s, status: live ? s.status : "error", lastErrorCode: code }));
      });

      socket.on("disconnect", () => {
        setState((s) => ({
          ...s,
          status: "disconnected",
          isPeerTyping: false,
        }));
      });

      socket.on("connect_error", () => {
        setState((s) => ({ ...s, status: "error" }));
      });

    })();

    // Socket.IO stops retrying after a server-side disconnect and backs off
    // up to 30 s otherwise; coming back online or to the tab retries now.
    const wake = () => {
      const socket = socketRef.current;
      if (cancelled || !socket || socket.connected || endedRef.current) return;
      if (document.visibilityState === "hidden") return;
      // connect() alone is a no-op while a backoff timer is pending;
      // disconnect() first drops that timer so the attempt starts now.
      socket.disconnect().connect();
    };
    window.addEventListener("online", wake);
    document.addEventListener("visibilitychange", wake);

    const maintainTimer = setInterval(() => void runMaintain(), MAINTAIN_INTERVAL_MS);
    const republishTimer = setInterval(() => void publishPrekeys(), REPUBLISH_INTERVAL_MS);

    return () => {
      cancelled = true;
      clearInterval(maintainTimer);
      clearInterval(republishTimer);
      window.removeEventListener("online", wake);
      document.removeEventListener("visibilitychange", wake);
      releaseChat();
      socketRef.current?.disconnect();
      socketRef.current = null;
      if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    };
  }, [chatId, processEnvelope, publishPrekeys, requestPeerBundle, retryPending, runMaintain, opts?.chatTtl]);

  useEffect(() => {
    endedRef.current = state.chatWiped || state.chatFrozen;
  }, [state.chatWiped, state.chatFrozen]);

  // D4: Recalculate peerActiveRecently on a 5s tick
  useEffect(() => {
    const timer = setInterval(() => {
      setState((s) => ({
        ...s,
        peerActiveRecently: s.lastPeerActivity > 0 && Date.now() - s.lastPeerActivity < 30_000,
      }));
    }, 5_000);
    return () => clearInterval(timer);
  }, []);

  /**
   * Encrypts for the chat's pinned peer. There is no plaintext path: until a peer has joined
   * and its bundle is verified, nothing is sent (a server must not be able to force a
   * downgrade by hiding the peer).
   */
  const encodeBody = useCallback(
    async (text: string): Promise<{ bodyType: MessageBodyType; body: string } | null> => {
      if (!chatId) return null;
      const body = await encryptOutgoing(chatId, text);
      if (body === null) {
        const peer = peerParticipantIdRef.current;
        if (peer) requestPeerBundle(peer);
        setState((s) => ({ ...s, lastErrorCode: "E2EE_NOT_READY" }));
        return null;
      }
      // E2EE bodies carry no length bucket: the padded ciphertext already fixes it.
      return { bodyType: MessageBodyType.E2EE, body };
    },
    [chatId, requestPeerBundle],
  );

  const sendMessage = useCallback(
    (
      text: string,
      opts?: { burnAfterReading?: boolean },
    ): void => {
      const socket = socketRef.current;
      if (!socket?.connected || !chatId || !identityRef.current) return;
      const identity = identityRef.current;
      const clientMessageId = crypto.randomUUID() as UUID;
      const createdAt = new Date().toISOString();

      // Optimistic append
      const optimistic: DecryptedMessage = {
        messageId: clientMessageId,
        chatId,
        senderDeviceId: identity.deviceId,
        createdAt,
        ttlSec: 86400,
        bodyType: MessageBodyType.E2EE,
        body: "",
        clientMessageId,
        plaintext: text,
        pending: true,
        burnAfterReading: opts?.burnAfterReading,
      };
      setState((s) => ({ ...s, messages: [...s.messages, optimistic] }));

      void (async () => {
        if (await isPeerBlocked(chatId)) {
          // OQ4: peer identity changed and hasn't been re-verified — refuse to send.
          setState((s) => ({
            ...s,
            peerIdentityBlocked: true,
            messages: s.messages.map((m) => (m.messageId === clientMessageId ? { ...m, pending: false, sendFailed: true } : m)),
          }));
          return;
        }
        const encoded = await encodeBody(text);
        if (encoded === null) {
          setState((s) => ({
            ...s,
            messages: s.messages.map((m) => (m.messageId === clientMessageId ? { ...m, pending: false, sendFailed: true } : m)),
          }));
          return;
        }
        const payload: SendMessagePayload = {
          chatId,
          clientMessageId,
          createdAt,
          ...encoded,
          burnAfterReading: opts?.burnAfterReading,
        };
        socket.emit(ChatEvents.SendMessage, payload);
      })();
    },
    [chatId, encodeBody],
  );

  const sendReaction = useCallback(
    (emoji: string, targetMessageId: string): void => {
      const socket = socketRef.current;
      if (!socket?.connected || !chatId || !identityRef.current) return;

      void (async () => {
        if (await isPeerBlocked(chatId)) {
          setState((s) => ({ ...s, peerIdentityBlocked: true }));
          return;
        }
        const body = JSON.stringify({ _brnrReaction: { emoji, targetMessageId } });
        const encoded = await encodeBody(body);
        if (encoded === null) return;
        const clientMessageId = crypto.randomUUID() as UUID;
        controlIdsRef.current.add(clientMessageId); // our own reaction echo is not a message
        const payload: SendMessagePayload = {
          chatId,
          clientMessageId,
          createdAt: new Date().toISOString(),
          ...encoded,
        };
        socket.emit(ChatEvents.SendMessage, payload);

        // Optimistically add our own reaction to state
        setState((s) => {
          const next = new Map(s.reactions);
          const existing = next.get(targetMessageId) ?? [];
          next.set(targetMessageId, [...existing, emoji]);
          return { ...s, reactions: next };
        });
      })();
    },
    [chatId, encodeBody],
  );

  const deleteMessage = useCallback(
    (messageId: UUID): void => {
      const socket = socketRef.current;
      if (!socket?.connected || !chatId) return;
      const payload: DeleteMessagePayload = { chatId, messageId };
      socket.emit(ChatEvents.DeleteMessage, payload);
      setState((s) => ({
        ...s,
        messages: s.messages.filter((m) => m.messageId !== messageId),
      }));
    },
    [chatId],
  );

  /**
   * Resolves true once the server confirms the wipe: its ack, or the room's
   * ChatWiped event, whichever arrives first. Nothing is cleared locally
   * unless it did, so the UI never claims a wipe that didn't happen.
   */
  const panicWipe = useCallback(async (): Promise<boolean> => {
    const socket = socketRef.current;
    if (!socket?.connected || !chatId) return false;
    let onWiped = () => {};
    // First answer wins. A lost ack still succeeds if the room's event came.
    const ok = await new Promise<boolean>((resolve) => {
      onWiped = () => resolve(true);
      socket.once(ChatEvents.ChatWiped, onWiped);
      const payload: PanicWipePayload = { chatId };
      socket
        .timeout(8_000)
        .emitWithAck(ChatEvents.PanicWipe, payload)
        .then((r: { ok?: boolean } | undefined) => resolve(r?.ok === true), () => resolve(false));
    });
    socket.off(ChatEvents.ChatWiped, onWiped);
    if (!ok) return false;
    plaintextRef.current.clear();
    pendingRef.current.clear();
    void forgetChat(chatId, { dropPin: true });
    setState((s) => ({ ...s, messages: [], chatWiped: true }));
    return true;
  }, [chatId]);

  // §3.1 report bundle: "the flagged message(s) plus up to the last 20
  // messages (or 10 minutes, whichever is smaller) of that chat's
  // already-decrypted local history". Reads only from local `messages`
  // state — never re-derives anything from ciphertext, and skips any
  // message this device never managed to decrypt.
  /**
   * The recent decrypted messages a report may include. With `upToMessageId` (reporting one
   * message), the bundle ends at that message, so it is the last one the reviewer reads.
   */
  const getReportableMessages = useCallback((upToMessageId?: string): ReportedMessageDto[] => {
    const myDeviceId = identityRef.current?.deviceId ?? null;
    const peerParticipantId = peerParticipantIdRef.current;
    const cutoff = Date.now() - REPORT_WINDOW_MS;

    const toDto = (m: DecryptedMessage): ReportedMessageDto | null => {
      if (!m.plaintext) return null;
      const sentAtMs = new Date(m.createdAt).getTime();
      if (!Number.isFinite(sentAtMs) || sentAtMs < cutoff) return null;
      const senderParticipantId =
        myDeviceId && m.senderDeviceId === myDeviceId
          ? (myDeviceId as ParticipantId)
          : peerParticipantId;
      if (!senderParticipantId) return null;
      return { senderParticipantId, plaintext: m.plaintext, sentAt: new Date(sentAtMs).toISOString() };
    };

    let candidates = state.messages;
    if (upToMessageId) {
      const end = state.messages.findIndex((m) => m.messageId === upToMessageId);
      // The reported message must itself be reportable, or the preview would mark another one.
      if (end < 0 || !toDto(state.messages[end])) return [];
      candidates = state.messages.slice(0, end + 1);
    }
    const eligible = candidates.map(toDto).filter((d): d is ReportedMessageDto => d !== null);
    return eligible.slice(-REPORT_MAX_MESSAGES);
  }, [state.messages]);

  // Takes an explicit `messages` bundle (rather than re-assembling from
  // current state) so the UI can show a preview and guarantee the bytes
  // sent on confirm are exactly the bytes the user reviewed.
  const sendReport = useCallback(
    (
      category: ReportCategory,
      messages: ReportedMessageDto[],
      note?: string,
    ): Promise<ReportBundleResponseDto> => {
      if (!chatId) return Promise.reject(new Error("NO_ACTIVE_CHAT"));
      const dto: ReportBundleRequestDto = {
        category,
        messages,
        note,
        devicePlatform: DevicePlatform.Web,
      };
      return submitReportApi(chatId, dto);
    },
    [chatId],
  );

  // §3.2 block: freeze the server-side rendezvous, then also record the
  // local device block-list entry — the local write is what stops *this*
  // device from ever rejoining via this code again, independent of the
  // server-side freeze which only disconnects the current sockets.
  const blockCurrentChat = useCallback(async (): Promise<void> => {
    if (!chatId || !participantIdRef.current || !identityRef.current) return;
    const dto: BlockChatRequestDto = {
      participantId: participantIdRef.current,
      deviceId: identityRef.current.deviceId,
    };
    await blockChatApi(chatId, dto);
    await blockChatCodeLocally(chatId);
    await forgetChat(chatId, { dropPin: true });
    socketRef.current?.disconnect();
    setState((s) => ({ ...s, chatFrozen: true, status: "disconnected" }));
  }, [chatId]);

  const disconnect = useCallback((): void => {
    socketRef.current?.disconnect();
    setState((s) => ({ ...s, status: "disconnected" }));
  }, []);

  const retryConnection = useCallback((): void => {
    const socket = socketRef.current;
    if (!socket || socket.connected) return;
    socket.disconnect().connect(); // skip any pending backoff (see wake)
    setState((s) => ({ ...s, status: "connecting" }));
  }, []);

  const typingStop = useCallback((): void => {
    const socket = socketRef.current;
    const participantId = participantIdRef.current;
    if (!isTypingRef.current) return;
    isTypingRef.current = false;
    if (typingTimerRef.current) {
      clearTimeout(typingTimerRef.current);
      typingTimerRef.current = null;
    }
    if (socket?.connected && chatId && participantId) {
      const payload: TypingPayload = { chatId, participantId };
      socket.emit(ChatEvents.TypingStop, payload);
    }
  }, [chatId]);

  const typingStart = useCallback((): void => {
    const socket = socketRef.current;
    const participantId = participantIdRef.current;
    if (!socket?.connected || !chatId || !participantId) return;
    if (!isTypingRef.current) {
      isTypingRef.current = true;
      const payload: TypingPayload = { chatId, participantId };
      socket.emit(ChatEvents.TypingStart, payload);
    }
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    typingTimerRef.current = setTimeout(() => {
      typingStop();
    }, TYPING_STOP_DEBOUNCE_MS);
  }, [chatId, typingStop]);

  const sendReadReceipt = useCallback(
    (messageId: string): void => {
      const socket = socketRef.current;
      if (!socket?.connected || !chatId) return;
      const payload: MessageSeenPayloadV1 = {
        chatId,
        messageId,
        seenAt: new Date().toISOString(),
      };
      socket.emit(ChatEvents.MessageSeen, payload);
    },
    [chatId],
  );

  const burnMessage = useCallback(
    (messageId: string): void => {
      const socket = socketRef.current;
      if (!socket?.connected || !chatId) return;
      socket.emit(ChatEvents.MessageBurn, { chatId, messageId });
      setState((s) => ({
        ...s,
        messages: s.messages.filter((m) => m.messageId !== messageId),
      }));
    },
    [chatId],
  );

  // Chat-scoped nickname — ephemeral (sessionStorage, not IndexedDB), no
  // crypto role, never linked across chats. Setting it to "" clears it.
  const setNickname = useCallback(
    (nickname: string): void => {
      const socket = socketRef.current;
      const participantId = participantIdRef.current;
      if (!chatId || !participantId) return;

      const trimmed = nickname.trim().slice(0, NICKNAME_MAX_LEN);
      writeStoredNickname(chatId, trimmed);
      setState((s) => ({ ...s, myNickname: trimmed || null }));

      if (!socket?.connected) return;
      const payload: SetNicknamePayload = {
        chatId,
        participantId,
        nickname: trimmed,
      };
      socket.emit(ChatEvents.SetNickname, payload);
    },
    [chatId],
  );

  // OQ4: explicit user acknowledgement that the peer's new identity key has
  // been re-verified (e.g. safety number compared out of band). Clears the
  // send block for this chat+participant.
  const acknowledgePeerIdentityChange = useCallback((): void => {
    const peerParticipantId = peerParticipantIdRef.current;
    if (!chatId || !peerParticipantId) return;
    void acknowledgePeerIdentityChangeInStore(chatId).then(() => {
      setState((s) => ({ ...s, peerIdentityBlocked: false }));
      retryPending();
      void runMaintain();
    });
  }, [chatId, retryPending, runMaintain]);

  return {
    state,
    sendMessage,
    sendReaction,
    deleteMessage,
    panicWipe,
    disconnect,
    retryConnection,
    typingStart,
    typingStop,
    sendReadReceipt,
    burnMessage,
    acknowledgePeerIdentityChange,
    getReportableMessages,
    sendReport,
    blockCurrentChat,
    setNickname,
  };
}

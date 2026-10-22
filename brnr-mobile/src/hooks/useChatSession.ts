import {
  type ChatId,
  type ChatTtlOption,
  type DeleteCapabilityErrorCode as DeleteCapabilityErrorCodeType,
  type DeleteEnvelope,
  DeleteCapabilityErrorCode,
  DELETE_TOKEN_HASH_ALGO,
  type ErrorPayload,
  type MessageEnvelope,
  type MessageSeenPayloadV1,
  type ParticipantId,
  type ParticipantJoinedPayload,
  type PrekeyBundleRequestPayload,
  type PrekeyBundleResponsePayloadV2,
  type ReportCategory,
  type ReportBundleResponseDto,
  type SendMessagePayload,
  type ServerHelloPayload,
  type UUID,
} from "@brnr/contracts";
import {
  E2EE_PROTOCOL,
  MAX_MESSAGE_LEN,
  MessageBodyType,
  REPORT_MAX_MESSAGES,
  REPORT_WINDOW_MS,
} from "@brnr/contracts";
import * as Crypto from "expo-crypto";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, type AppStateStatus } from "react-native";
import type { BannerState } from "../app/types";
import { ensureFreshAccessToken } from "../auth/tokenManager";
import {
  blockChat as blockChatRequest,
  submitReport as submitReportRequest,
} from "../api/chats";
import {
  acknowledgePeerIdentityChange,
  decryptIncoming,
  dropPeerIfNotInRoster,
  encryptOutgoing,
  forgetChat,
  getOrCreateChatParticipantId,
  helloBundle,
  maintain,
  observePeerBundle,
  peerPin,
  prekeyPublishPayloads,
  safetyNumber,
  touchChat,
} from "../crypto/e2ee";
import { usePanicWipe } from "../hooks/usePanicWipe";
import type { SessionState } from "../state/session";
import { Copy } from "../styles/microcopy";
import { computeSinceISO, getDevicePlatform, sessionStore } from "../state/session";
import { blockChatLocally, isChatBlocked } from "../state/preferences";
import { registerWakePushHandler } from "../utils/notifications";
import { sound } from "../utils/sound";
import { createChatSocket, type ChatSocketClient } from "../ws/chat";

type ConnectChatOptions = Readonly<{
  preserveScreen?: boolean;
  fatalOnFailure?: boolean;
  skipUnauthReset?: boolean;
  ttl?: ChatTtlOption;
}>;

const MESSAGE_FLUSH_MS = 24;
const CONNECT_TIMEOUT_MS = 12_000;
const DELETE_TOKEN_BYTE_LEN = 32;
const DELETE_ACTION_ERROR_FAILED = "DELETE_FAILED" as const;
/** Recovery and refresh are re-checked on this interval while connected (SPEC §8.4). */
const MAINTAIN_INTERVAL_MS = 60_000;
/** The server keeps a published bundle 30 min; republish well inside that. */
const REPUBLISH_INTERVAL_MS = 20 * 60_000;
/** Each bundle request pops one of the peer's OTPs, so requests are spaced out. */
const BUNDLE_REQUEST_MIN_GAP_MS = 15_000;

type DeleteActionError = Readonly<{
  code: DeleteCapabilityErrorCodeType | typeof DELETE_ACTION_ERROR_FAILED;
}>;

type UseChatSessionOptions = Readonly<{
  navigate: (to: 'start' | 'chat', chatId?: string) => void;
  setBanner: (next: BannerState | null) => void;
  runBootstrap: (opts?: { clearBanner?: boolean }) => void;
}>;

/**
 * Display-only preview of a message that would be included in a report bundle.
 * `isOwn` is derived locally (never sent to the server) so ReportSheet can
 * render "You" / "Them" without needing the raw chatParticipantId threaded
 * through props. The exact same array (minus `isOwn`) is what gets POSTed —
 * see submitReport() below — so what the user previews is what is sent.
 */
export type ReportPreviewMessage = Readonly<{
  senderParticipantId: string;
  plaintext: string;
  sentAt: string;
  isOwn: boolean;
}>;

type UseChatSessionResult = Readonly<{
  snap: SessionState;
  connectChat: (chatId: ChatId, opts?: { preserveScreen?: boolean; ttl?: ChatTtlOption }) => Promise<void>;
  sendMessage: (text: string, clientMessageId: UUID, opts?: { burnAfterReading?: boolean }) => Promise<void>;
  deleteMessage: (messageId: UUID) => Promise<void>;
  disconnectChat: () => Promise<void>;
  retryConnection: () => void;
  panicWipe: () => void;
  /** Epoch ms timestamp updated each time a new participant joins. Null until first join. */
  participantJoinedAt: number | null;
  /** True while the remote peer is actively typing. Auto-clears after 4 s of silence. */
  isPeerTyping: boolean;
  typingStart: (payload: import("@brnr/contracts").TypingPayload) => void;
  typingStop: (payload: import("@brnr/contracts").TypingPayload) => void;
  /** The most recent messageId the peer has confirmed seeing (null until first receipt arrives). */
  peerSeenMessageId: string | null;
  /** Send a read receipt for the given messageId (no-op if showReadReceipts is false). */
  sendReadReceipt: (messageId: string) => void;
  /** Compute the safety number for the current chat session.
   *  Returns null if own or peer identity key is not yet available. */
  getSafetyNumber: () => Promise<{ number: string; changed: boolean } | null>;
  /** The user compared the changed safety number: resume the chat (OQ4). */
  acknowledgeIdentityChange: () => Promise<void>;
  /** Synchronous preview of the message bundle a report would include right now. */
  getReportPreview: () => ReportPreviewMessage[];
  /** Submits exactly the given (previously previewed) message bundle. Returns null on failure. */
  submitReport: (input: {
    category: ReportCategory;
    note?: string;
    messages: ReadonlyArray<ReportPreviewMessage>;
  }) => Promise<ReportBundleResponseDto | null>;
  /** Blocks the current chat: server-side freeze + local device block-list, then disconnects and navigates to start. */
  blockChat: () => Promise<void>;
}>;

function isErrorPayload(v: unknown): v is ErrorPayload {
  if (!v || typeof v !== "object") return false;
  const candidate = v as Record<string, unknown>;
  return typeof candidate.code === "string";
}

function createDeleteActionError(code: DeleteActionError["code"]): DeleteActionError {
  return { code };
}

function createDeleteToken(): string {
  return Array.from(Crypto.getRandomBytes(DELETE_TOKEN_BYTE_LEN), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function hashDeleteToken(token: string): Promise<string> {
  if (DELETE_TOKEN_HASH_ALGO !== "sha256") {
    throw new Error("UNSUPPORTED_DELETE_TOKEN_HASH_ALGO");
  }
  return Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, token, {
    encoding: Crypto.CryptoEncoding.HEX,
  });
}

export function useChatSession({
  navigate,
  setBanner,
  runBootstrap,
}: UseChatSessionOptions): UseChatSessionResult {
  const connectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingChatIdRef = useRef<ChatId | null>(null);
  const intentionalDisconnectRef = useRef(false);
  const wasBackgroundedRef = useRef(false);
  const activeChatIdRef = useRef<ChatId | null>(null);
  const hasEverConnectedForThisChatRef = useRef(false);
  const unauthRetryAttemptedRef = useRef(false);
  const appStateRef = useRef<AppStateStatus>(AppState.currentState);
  /** E2EE envelopes waiting for a verified, unblocked pin of their sender. */
  const pendingKeysRef = useRef<Map<string, MessageEnvelope>>(new Map());
  /** Incoming envelopes are decrypted one at a time, in arrival order. */
  const decryptQueueRef = useRef<Promise<unknown>>(Promise.resolve());
  const maintainRef = useRef<Promise<unknown>>(Promise.resolve());
  const skipTooLargeRef = useRef(0);
  /** clientMessageIds of our own control messages, so their echo is never shown. */
  const controlIdsRef = useRef<Set<string>>(new Set());
  const lastBundleRequestRef = useRef<Map<string, number>>(new Map());
  const runMaintainRef = useRef<() => Promise<unknown>>(async () => undefined);
  const publishPrekeysRef = useRef<(chatId: ChatId, participantId: ParticipantId) => Promise<void>>(
    async () => undefined,
  );
  const retryPendingRef = useRef<(chatId: ChatId, participantId: ParticipantId) => void>(() => undefined);
  const requestBundleRef = useRef<(chatId: ChatId, self: ParticipantId, peer: ParticipantId) => void>(() => undefined);
  const pendingDecryptRef = useRef<Map<string, MessageEnvelope>>(new Map());
  const peerParticipantIdRef = useRef<ParticipantId | null>(null);
  const messageQueueRef = useRef<Map<string, MessageEnvelope>>(new Map());
  const messageFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seenMessageIdsRef = useRef<Set<string>>(new Set());
  const reconnectCountRef = useRef(0);

  const [snap, setSnap] = useState(() => sessionStore.getSnapshot());
  useEffect(
    () => sessionStore.subscribe(() => setSnap(sessionStore.getSnapshot())),
    [],
  );

  const [participantJoinedAt, setParticipantJoinedAt] = useState<number | null>(null);
  const [isPeerTyping, setIsPeerTyping] = useState(false);
  const [peerSeenMessageId, setPeerSeenMessageId] = useState<string | null>(null);
  const peerTypingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const socketRef = useRef<ChatSocketClient | null>(null);
  const connectChatRef = useRef(
    async (_chatId: ChatId, opts: ConnectChatOptions = {}): Promise<void> => {
      void opts;
    },
  );

  const destroySocketClient = useCallback((): void => {
    try {
      socketRef.current?.destroy();
    } catch {
      // ignore
    } finally {
      socketRef.current = null;
    }
  }, []);

  function clearConnectTimer(): void {
    if (connectTimerRef.current) {
      clearTimeout(connectTimerRef.current);
      connectTimerRef.current = null;
    }
  }

  function clearMessageFlushTimer(): void {
    if (messageFlushTimerRef.current) {
      clearTimeout(messageFlushTimerRef.current);
      messageFlushTimerRef.current = null;
    }
  }

  function clearQueuedMessages(): void {
    clearMessageFlushTimer();
    messageQueueRef.current.clear();
  }

  function resetActiveChatTracking(): void {
    activeChatIdRef.current = null;
    hasEverConnectedForThisChatRef.current = false;
    unauthRetryAttemptedRef.current = false;
    peerParticipantIdRef.current = null;
    pendingDecryptRef.current.clear();
    pendingKeysRef.current.clear(); // never replay one chat's envelopes into another
    seenMessageIdsRef.current.clear();
    clearQueuedMessages();
    setPeerSeenMessageId(null);
  }

  function flushMessageQueue(): void {
    clearMessageFlushTimer();

    const queued = Array.from(messageQueueRef.current.values());
    messageQueueRef.current.clear();
    if (queued.length === 0) return;

    for (const env of queued) {
      seenMessageIdsRef.current.add(env.messageId);
    }
    sessionStore.upsertMessages(queued);

    if (__DEV__ && queued.length > 1) {
      console.debug(`[chat-perf] flushed message burst size=${queued.length}`);
    }
  }

  function scheduleMessageFlush(): void {
    if (messageFlushTimerRef.current) return;
    messageFlushTimerRef.current = setTimeout(() => {
      flushMessageQueue();
    }, MESSAGE_FLUSH_MS);
  }

  /** Delete path for this chat's sessions and pin (SPEC §8.5): wipe, freeze, block. */
  function forgetCurrentChat(): void {
    const snapNow = sessionStore.getSnapshot();
    // Server-sent wipe/freeze: sessions go, the pin stays (a fake wipe must not reset TOFU).
    if (snapNow.chatId && snapNow.deviceId)
      void forgetChat(snapNow.deviceId, snapNow.chatId, { dropPin: false }).catch(() => undefined);
    pendingKeysRef.current.clear();
  }

  function enqueueIncomingMessage(env: MessageEnvelope): boolean {
    if (seenMessageIdsRef.current.has(env.messageId)) return false;
    if (messageQueueRef.current.has(env.messageId)) return false;
    messageQueueRef.current.set(env.messageId, env);
    scheduleMessageFlush();
    return true;
  }

  function shouldTreatAsFatalFailure(fatalOnFailure?: boolean): boolean {
    if (fatalOnFailure !== undefined) return fatalOnFailure;
    return !hasEverConnectedForThisChatRef.current;
  }

  function handleFatalJoinFailure(message: string): void {
    clearConnectTimer();
    clearQueuedMessages();
    destroySocketClient();
    pendingChatIdRef.current = null;
    sessionStore.setChatId(null);
    sessionStore.setConnectionStatus("error");
    setBanner({ kind: "error", text: message });
    navigate("start");
    resetActiveChatTracking();
  }

  async function connectChat(
    chatId: ChatId,
    opts: ConnectChatOptions = {},
  ): Promise<void> {
    try {
      // Local, zero-round-trip check: never even attempt to reach a chat this
      // device has blocked, regardless of how the code was obtained again.
      if (await isChatBlocked(chatId)) {
        setBanner({ kind: "warn", text: Copy.block.blockedCannotRejoin });
        return;
      }

      const latest = sessionStore.getSnapshot();
      if (!latest.deviceId) {
        setBanner({
          kind: "warn",
          text: Copy.errors.stillInitializingRetryConnect,
        });
        runBootstrap({ clearBanner: false });
        return;
      }

      if (activeChatIdRef.current !== chatId) {
        activeChatIdRef.current = chatId;
        hasEverConnectedForThisChatRef.current = false;
        unauthRetryAttemptedRef.current = false;
      }

      if (!opts.skipUnauthReset) {
        unauthRetryAttemptedRef.current = false;
      }

      clearConnectTimer();

      pendingChatIdRef.current = chatId;
      intentionalDisconnectRef.current = false;

      sessionStore.setChatId(chatId);
      sessionStore.setConnectionStatus("connecting");
      setBanner({
        kind: "info",
        text: opts.preserveScreen ? Copy.chat.retrying : Copy.status.connecting,
      });

      const refreshResult = await ensureFreshAccessToken({ minTtlMs: 60_000 });
      const snapAfterRefresh = sessionStore.getSnapshot();

      if (!snapAfterRefresh.accessToken || !snapAfterRefresh.deviceId) {
        handleFatalJoinFailure(Copy.errors.sessionUnavailable);
        return;
      }

      if (!refreshResult.ok) {
        setBanner({
          kind: "warn",
          text: Copy.errors.sessionRefreshFailed,
        });
      }

      const socket = ensureSocket();
      const since = computeSinceISO(snapAfterRefresh.messages);
      // Keys are device-only keychain items: on a locked device (e.g. a wake push) they are
      // unreadable, which must not end the chat when the caller asked for a non-fatal connect.
      const keysUnavailable = (): void => {
        if (shouldTreatAsFatalFailure(opts.fatalOnFailure)) {
          handleFatalJoinFailure(Copy.errors.unableToInitChatIdentity);
        } else {
          pendingChatIdRef.current = null;
          sessionStore.setConnectionStatus("error");
        }
      };
      let participantId: ParticipantId;
      let e2eeDeviceBundle;
      try {
        participantId = await getOrCreateChatParticipantId(snapAfterRefresh.deviceId, chatId);
        // The hello bundle never consumes OTPs; they are published after ServerHello.
        e2eeDeviceBundle = await helloBundle(snapAfterRefresh.deviceId);
      } catch {
        keysUnavailable();
        return;
      }
      sessionStore.setChatParticipantId(participantId);

      socket.clientHello({
        accessToken: snapAfterRefresh.accessToken,
        deviceId: snapAfterRefresh.deviceId,
        chatId,
        participantId,
        since,
        e2eeProtocol: E2EE_PROTOCOL,
        e2eeDeviceBundle,
        chatTtl: opts.ttl,
      });

      socket.connect();

      if (opts.preserveScreen || hasEverConnectedForThisChatRef.current) {
        navigate("chat", chatId);
      } else {
        navigate("start");
      }

      connectTimerRef.current = setTimeout(() => {
        const snapNow = sessionStore.getSnapshot();
        if (snapNow.connectionStatus === "connected") return;
        if (pendingChatIdRef.current !== chatId) return;

        try {
          socketRef.current?.disconnect();
        } catch {
          // ignore
        }

        if (shouldTreatAsFatalFailure(opts.fatalOnFailure)) {
          handleFatalJoinFailure(Copy.errors.connectionTimedOut);
          return;
        }

        pendingChatIdRef.current = null;
        sessionStore.setConnectionStatus("error");
        setBanner({
          kind: "error",
          text: Copy.errors.reconnectionTimedOut,
        });
      }, CONNECT_TIMEOUT_MS);
    } catch (err) {
      if (__DEV__) {
        const msg = err instanceof Error ? err.message : String(err);
        console.debug("[chat-connect] failed", msg);
      }
      const message =
        err instanceof Error && err.message
          ? Copy.errors.connectionFailedGeneric(err.message)
          : Copy.errors.connectionFailedFallback;
      handleFatalJoinFailure(message);
    }
  }

  connectChatRef.current = connectChat;

  async function reconnectAfterUnauth(chatId: ChatId): Promise<void> {
    const refreshResult = await ensureFreshAccessToken({ minTtlMs: 60_000 });

    if (!refreshResult.ok) {
      if (shouldTreatAsFatalFailure()) {
        handleFatalJoinFailure(Copy.errors.authFailed);
      } else {
        sessionStore.setConnectionStatus("error");
        setBanner({ kind: "error", text: Copy.errors.authFailedSimple });
      }
      return;
    }

    intentionalDisconnectRef.current = true;
    try {
      socketRef.current?.disconnect();
    } catch {
      // ignore
    }

    await connectChat(chatId, {
      preserveScreen: hasEverConnectedForThisChatRef.current,
      fatalOnFailure: !hasEverConnectedForThisChatRef.current,
      skipUnauthReset: true,
    });
  }

  useEffect(() => {
    let disposed = false;
    let cleanup: (() => void) | null = null;

    void (async () => {
      cleanup = await registerWakePushHandler(() => {
        const latest = sessionStore.getSnapshot();
        const chatId = latest.chatId;
        if (!chatId) return;
        if (
          latest.connectionStatus === "connected" ||
          latest.connectionStatus === "connecting"
        ) {
          return;
        }

        void connectChatRef.current(chatId, {
          preserveScreen: true,
          fatalOnFailure: false,
        });
      });

      if (disposed && cleanup) {
        cleanup();
        cleanup = null;
      }
    })();

    return () => {
      disposed = true;
      if (cleanup) {
        cleanup();
        cleanup = null;
      }
    };
  }, []);

  const panicWipe = usePanicWipe({
    socketRef,
    onAfterWipe: () => {
      pendingChatIdRef.current = null;
      clearConnectTimer();
      clearQueuedMessages();
      resetActiveChatTracking();
      navigate("start");
      setBanner({
        kind: "warn",
        text: Copy.errors.panicWipeCompleted,
      });
      runBootstrap({ clearBanner: false });
    },
  });

  const handlers = useMemo(() => {
    function requestPeerBundle(chatId: ChatId, selfParticipantId: ParticipantId, peer: ParticipantId): void {
      const now = Date.now();
      if (now - (lastBundleRequestRef.current.get(peer) ?? 0) < BUNDLE_REQUEST_MIN_GAP_MS) return;
      lastBundleRequestRef.current.set(peer, now);
      socketRef.current?.prekeyBundleRequest({
        v: 1,
        chatId,
        requesterParticipantId: selfParticipantId,
        targetParticipantId: peer,
      });
    }

    /** Rotates/tops up prekeys as needed and publishes the bundle and any new OTPs. */
    async function publishPrekeys(chatId: ChatId, participantId: ParticipantId): Promise<void> {
      const deviceId = sessionStore.getSnapshot().deviceId;
      const socket = socketRef.current;
      if (!deviceId || !socket) return;
      const p = await prekeyPublishPayloads(deviceId, chatId, participantId);
      socket.prekeyBundlePublish(p.bundle);
      if (p.otps) socket.oneTimePrekeysPublish(p.otps);
    }

    /** Recovery and refresh for the current peer (SPEC §8.4), one run at a time. */
    function runMaintain(): Promise<unknown> {
      const next = maintainRef.current.then(async () => {
        const snapNow = sessionStore.getSnapshot();
        const peer = peerParticipantIdRef.current;
        if (!snapNow.chatId || !snapNow.deviceId || !snapNow.chatParticipantId || !peer) return;
        if (snapNow.connectionStatus !== "connected") return;
        const r = await maintain(snapNow.deviceId, snapNow.chatId, true, skipTooLargeRef.current > 1);
        if (r.needBundle) requestPeerBundle(snapNow.chatId, snapNow.chatParticipantId, peer);
        if (r.control) {
          skipTooLargeRef.current = 0;
          // The control message looks like any short message to the server; the peer drops it.
          const clientMessageId = Crypto.randomUUID() as UUID;
          controlIdsRef.current.add(clientMessageId);
          const ack = await socketRef.current
            ?.sendMessage({
              chatId: snapNow.chatId,
              clientMessageId,
              createdAt: new Date().toISOString(),
              bodyType: MessageBodyType.E2EE,
              body: r.control,
            })
            .catch(() => undefined);
          // A local tombstone keeps our own control message out of every later sync.
          if (ack?.messageId) sessionStore.applyTombstone(ack.messageId);
        }
      });
      maintainRef.current = next.catch(() => undefined);
      return next;
    }
    runMaintainRef.current = runMaintain;
    requestBundleRef.current = requestPeerBundle;
    publishPrekeysRef.current = publishPrekeys;

    function processIncomingE2EE(chatId: ChatId, ownParticipantId: ParticipantId, env: MessageEnvelope): void {
      if (env.bodyType !== MessageBodyType.E2EE) return;
      const deviceId = sessionStore.getSnapshot().deviceId;
      if (!deviceId || env.senderDeviceId === deviceId) return; // own messages show their pending copy
      pendingDecryptRef.current.set(env.messageId, env);
      const run = decryptQueueRef.current.then(async () => {
        const outcome = await decryptIncoming(
          deviceId,
          chatId,
          env.senderDeviceId,
          env.body,
          (pid) => pid === peerParticipantIdRef.current,
        );
        pendingDecryptRef.current.delete(env.messageId);
        if (outcome.kind === "text") {
          pendingKeysRef.current.delete(env.messageId);
          sessionStore.cacheDecryptedPlaintext(env.messageId, outcome.text, env.createdAt, env.senderDeviceId);
          return;
        }
        if (outcome.kind === "control") {
          sessionStore.applyTombstone(env.messageId); // never shown
          return;
        }
        if (outcome.kind === "pending") {
          // Shown as "setting up…" until the sender's bundle is verified and pinned.
          pendingKeysRef.current.set(env.messageId, env);
          const peer = peerParticipantIdRef.current;
          if (peer) requestPeerBundle(chatId, ownParticipantId, peer);
          return;
        }
        sessionStore.markDecryptionFailed(env.messageId);
        if (outcome.skipTooLarge) skipTooLargeRef.current += 1;
        if (outcome.recovery || outcome.skipTooLarge) void runMaintain();
      });
      // A storage error (for example keys unreadable while the device is locked) is not a
      // verdict on the message: keep it waiting and retry with the next bundle or unlock.
      decryptQueueRef.current = run.catch(() => {
        pendingDecryptRef.current.delete(env.messageId);
        pendingKeysRef.current.set(env.messageId, env);
      });
    }

    function retryPending(chatId: ChatId, ownParticipantId: ParticipantId): void {
      const waiting = [...pendingKeysRef.current.values()];
      pendingKeysRef.current.clear();
      for (const env of waiting) processIncomingE2EE(chatId, ownParticipantId, env);
    }
    retryPendingRef.current = retryPending;

    return {
      onServerHello: (payload: ServerHelloPayload) => {
        // v2 is E2EE only: plaintext envelopes cannot be authenticated and are never shown.
        const msgs = (payload.sync.messages ?? []).filter((m) => m.bodyType === MessageBodyType.E2EE);
        const tombs = payload.sync.tombstones ?? [];
        clearQueuedMessages();
        seenMessageIdsRef.current = new Set(msgs.map((msg) => msg.messageId));

        sessionStore.setMessages(msgs);

        for (const t of tombs) {
          sessionStore.applyTombstone(t.messageId);
        }

        const currentChatId =
          sessionStore.getSnapshot().chatId ?? pendingChatIdRef.current;
        if (payload.self?.participantId) {
          sessionStore.setChatParticipantId(payload.self.participantId);
        }
        const currentParticipantId = sessionStore.getSnapshot().chatParticipantId;
        const peerParticipantId =
          payload.roster.find((p) => p.participantId !== currentParticipantId)
            ?.participantId ?? null;
        peerParticipantIdRef.current = peerParticipantId;
        if (currentChatId) {
          activeChatIdRef.current = currentChatId;
          hasEverConnectedForThisChatRef.current = true;
          pendingDecryptRef.current.clear();
        }

        const chatIdForDecrypt = currentChatId;
        const ownDeviceId = sessionStore.getSnapshot().deviceId;
        if (chatIdForDecrypt && currentParticipantId && ownDeviceId) {
          void (async () => {
            await touchChat(ownDeviceId, chatIdForDecrypt).catch(() => undefined);
            await publishPrekeys(chatIdForDecrypt, currentParticipantId).catch(() => undefined);
            // Sessions with a peer who left the roster are deleted (plan §8.4).
            await dropPeerIfNotInRoster(
              ownDeviceId,
              chatIdForDecrypt,
              payload.roster.map((p) => p.participantId),
            ).catch(() => undefined);
            if (peerParticipantId) requestPeerBundle(chatIdForDecrypt, currentParticipantId, peerParticipantId);
            for (const msg of msgs) processIncomingE2EE(chatIdForDecrypt, currentParticipantId, msg);
          })();
        }
        setBanner(null);
        pendingChatIdRef.current = null;
        unauthRetryAttemptedRef.current = false;

        sessionStore.setConnectionStatus("connected");
        navigate("chat", currentChatId ?? sessionStore.getSnapshot().chatId ?? undefined);

        clearConnectTimer();
      },

      onMessageDeleted: (payload: DeleteEnvelope) => {
        sessionStore.applyTombstone(payload.messageId);
        pendingDecryptRef.current.delete(payload.messageId);
        seenMessageIdsRef.current.delete(payload.messageId);
        messageQueueRef.current.delete(payload.messageId);
      },

      onParticipantJoined: (_payload: ParticipantJoinedPayload) => {
        setParticipantJoinedAt(Date.now());

        // A new peer joining is also a natural point to top up the OTP pool
        // (best-effort — only actually publishes when below the watermark).
        const snapNow = sessionStore.getSnapshot();
        if (snapNow.chatId && snapNow.chatParticipantId) {
          // Republish (and top up OTPs) so the new joiner can find us, then fetch theirs.
          void publishPrekeys(snapNow.chatId, snapNow.chatParticipantId).catch(() => undefined);
          const joined = _payload?.participant?.participantId;
          if (joined && joined !== snapNow.chatParticipantId) {
            peerParticipantIdRef.current = joined;
            requestPeerBundle(snapNow.chatId, snapNow.chatParticipantId, joined);
          }
        }
      },

      onError: (payload: ErrorPayload) => {
        if (payload.code === "CHAT_FULL") {
          pendingChatIdRef.current = null;
          clearConnectTimer();
          clearQueuedMessages();
          destroySocketClient();
          resetActiveChatTracking();
          sessionStore.clearChatState();
          setBanner({
            kind: "error",
            text: Copy.errors.chatFull,
          });
          navigate("start");
          return;
        }

        if (payload.code === "CHAT_WIPED") {
          forgetCurrentChat();
          pendingChatIdRef.current = null;
          clearConnectTimer();
          clearQueuedMessages();
          destroySocketClient();
          resetActiveChatTracking();
          sessionStore.clearChatState();
          setBanner({
            kind: "warn",
            text: Copy.errors.chatWipedCannotRejoin,
          });
          navigate("start");
          return;
        }

        if (payload.code === "CHAT_FROZEN") {
          forgetCurrentChat();
          pendingChatIdRef.current = null;
          clearConnectTimer();
          clearQueuedMessages();
          destroySocketClient();
          resetActiveChatTracking();
          sessionStore.clearChatState();
          setBanner({
            kind: "warn",
            text: Copy.block.chatFrozenBanner,
          });
          navigate("start");
          return;
        }

        if (payload.code === "UNAUTHENTICATED") {
          const reconnectChatId =
            pendingChatIdRef.current ?? sessionStore.getSnapshot().chatId;
          if (!reconnectChatId) {
            sessionStore.setConnectionStatus("error");
            setBanner({ kind: "error", text: Copy.errors.authFailedSimple });
            return;
          }

          if (unauthRetryAttemptedRef.current) {
            if (shouldTreatAsFatalFailure()) {
              handleFatalJoinFailure(Copy.errors.authFailed);
            } else {
              sessionStore.setConnectionStatus("error");
              setBanner({ kind: "error", text: Copy.errors.authFailedSimple });
            }
            return;
          }

          unauthRetryAttemptedRef.current = true;
          void reconnectAfterUnauth(reconnectChatId);
          return;
        }

        const msg =
          payload.code === "RATE_LIMITED"
            ? Copy.errors.rateLimited
            : payload.message || Copy.errors.connectionFailedFallback;

        setBanner({ kind: "error", text: msg });
        sessionStore.setConnectionStatus("error");

        if (pendingChatIdRef.current && shouldTreatAsFatalFailure()) {
          handleFatalJoinFailure(msg);
        }
      },

      onMessageCreated: (env: MessageEnvelope) => {
        if (env.bodyType !== MessageBodyType.E2EE) return; // v2 is E2EE only
        if (env.clientMessageId && controlIdsRef.current.has(env.clientMessageId)) return; // our control echo
        const queued = enqueueIncomingMessage(env);
        if (!queued) return;

        const snapNow = sessionStore.getSnapshot();
        if (!snapNow.chatId || !snapNow.chatParticipantId) return;
        processIncomingE2EE(snapNow.chatId, snapNow.chatParticipantId, env);

        // Burn-after-reading: emit burn immediately if we are the recipient (not the sender).
        if (env.burnAfterReading && env.senderDeviceId !== snapNow.deviceId) {
          socketRef.current?.messageBurn({ chatId: env.chatId, messageId: env.messageId });
        }
      },

      onPrekeyBundleRequest: (payload: PrekeyBundleRequestPayload) => {
        const snapNow = sessionStore.getSnapshot();
        const currentChatId = snapNow.chatId;
        const ownParticipantId = snapNow.chatParticipantId;
        if (!currentChatId || payload.chatId !== currentChatId) return;
        if (!ownParticipantId || payload.targetParticipantId !== ownParticipantId) return;

        void publishPrekeys(currentChatId, ownParticipantId).catch(() => undefined);
      },

      onPrekeyBundleResponse: (payload: PrekeyBundleResponsePayloadV2) => {
        const snapNow = sessionStore.getSnapshot();
        const currentChatId = snapNow.chatId;
        const ownParticipantId = snapNow.chatParticipantId;
        if (!currentChatId || payload.chatId !== currentChatId) return;
        if (!ownParticipantId || payload.requesterParticipantId !== ownParticipantId) return;

        const deviceId = snapNow.deviceId;
        if (payload.v !== 2 || !payload.found || !payload.bundle || !deviceId) return;
        const bundle = payload.bundle;
        void (async () => {
          const result = await observePeerBundle(deviceId, currentChatId, payload.targetParticipantId, bundle);
          // A tampered or invalid bundle is never pinned or used.
          if (!result.verified) return;
          peerParticipantIdRef.current = payload.targetParticipantId;
          if (result.blocked) {
            setBanner({ kind: "error", text: Copy.chat.safetyNumberChangedBody });
            return;
          }
          retryPending(currentChatId, ownParticipantId);
          void runMaintain();
        })();
      },

      onTypingStart: () => {
        if (peerTypingTimerRef.current) {
          clearTimeout(peerTypingTimerRef.current);
        }
        setIsPeerTyping(true);
        // Auto-clear after 4 s if no further typing events arrive
        peerTypingTimerRef.current = setTimeout(() => {
          setIsPeerTyping(false);
          peerTypingTimerRef.current = null;
        }, 4_000);
      },

      onTypingStop: () => {
        if (peerTypingTimerRef.current) {
          clearTimeout(peerTypingTimerRef.current);
          peerTypingTimerRef.current = null;
        }
        setIsPeerTyping(false);
      },

      onMessageSeen: (payload: MessageSeenPayloadV1) => {
        setPeerSeenMessageId(payload.messageId);
      },

      onChatWiped: () => {
        forgetCurrentChat();
        pendingChatIdRef.current = null;
        clearConnectTimer();
        clearQueuedMessages();
        destroySocketClient();
        resetActiveChatTracking();
        sessionStore.clearChatState();
        setBanner({
          kind: "warn",
          text: Copy.errors.chatWipedCannotRejoin,
        });
        navigate("start");
      },

      onConnect: () => {
        reconnectCountRef.current += 1;
        if (__DEV__) {
          console.debug(`[chat-perf] socket connected count=${reconnectCountRef.current}`);
        }
        sessionStore.setConnectionStatus("connecting");
      },

      onDisconnect: () => {
        clearQueuedMessages();
        sessionStore.setConnectionStatus("disconnected");

        clearConnectTimer();

        if (intentionalDisconnectRef.current) {
          intentionalDisconnectRef.current = false;
          return;
        }

        if (pendingChatIdRef.current && shouldTreatAsFatalFailure()) {
          handleFatalJoinFailure(Copy.errors.connectionFailedFallback);
          return;
        }

        if (sessionStore.getSnapshot().chatId) {
          setBanner({ kind: "warn", text: Copy.errors.disconnectedTapRetry });
        }
      },
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [destroySocketClient, runBootstrap, setBanner, navigate, setParticipantJoinedAt]);

  function ensureSocket(): ChatSocketClient {
    if (!socketRef.current) {
      socketRef.current = createChatSocket(handlers);
    }
    return socketRef.current;
  }

  useEffect(() => {
    const sub = AppState.addEventListener("change", (nextState) => {
      const prevState = appStateRef.current;
      appStateRef.current = nextState;

      const wasActive = prevState === "active";
      const isNowBackgrounded =
        nextState === "background" || nextState === "inactive";

      if (wasActive && isNowBackgrounded) {
        wasBackgroundedRef.current = true;
        if (socketRef.current?.isConnected()) {
          intentionalDisconnectRef.current = true;
          try {
            socketRef.current.disconnect();
          } catch {
            // ignore
          }
        }
        return;
      }

      if (nextState === "active") {
        // Keys may have become readable again (device unlocked): retry waiting messages.
        const snapActive = sessionStore.getSnapshot();
        if (snapActive.chatId && snapActive.chatParticipantId)
          retryPendingRef.current(snapActive.chatId, snapActive.chatParticipantId);
      }

      if (nextState === "active" && wasBackgroundedRef.current) {
        wasBackgroundedRef.current = false;
        const latest = sessionStore.getSnapshot();
        if (latest.chatId) {
          void connectChat(latest.chatId, {
            preserveScreen: true,
            fatalOnFailure: !hasEverConnectedForThisChatRef.current,
          });
        }
      }
    });

    return () => {
      sub.remove();
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [destroySocketClient]);

  useEffect(() => {
    return () => {
      clearConnectTimer();
      clearQueuedMessages();
      destroySocketClient();
      sound.cleanup();
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function disconnectChat(): Promise<void> {
    intentionalDisconnectRef.current = true;
    pendingChatIdRef.current = null;
    clearConnectTimer();
    clearQueuedMessages();
    resetActiveChatTracking();

    try {
      destroySocketClient();
    } catch {
      // ignore
    }

    sessionStore.setChatId(null);
    sessionStore.setConnectionStatus("disconnected");

    setBanner(null);
    navigate("start");
  }

  async function sendMessage(
    text: string,
    clientMessageId: UUID,
    opts?: { burnAfterReading?: boolean },
  ): Promise<void> {
    const latest = sessionStore.getSnapshot();
    if (!latest.chatId || !latest.deviceId) throw new Error("NOT_READY");

    const trimmed = text.trim();
    if (!trimmed) throw new Error("EMPTY");
    if (trimmed.length > MAX_MESSAGE_LEN) throw new Error("TOO_LONG");

    const socket = ensureSocket();
    try {
      if (__DEV__) {
        console.debug("[chat-send] start", latest.chatId);
      }

      const createdAt = new Date().toISOString();
      let deleteTokenHash: string | undefined;
      let deleteToken: string | undefined;

      try {
        deleteToken = createDeleteToken();
        deleteTokenHash = await hashDeleteToken(deleteToken);
      } catch {
        deleteToken = undefined;
        deleteTokenHash = undefined;
      }

      // E2EE only (plan §8.7): until the peer's bundle is verified and pinned, nothing is
      // sent, so a server cannot force a plaintext downgrade by hiding the peer.
      const selfParticipantId = latest.chatParticipantId;
      const peerParticipantId = peerParticipantIdRef.current;
      const body = await encryptOutgoing(latest.deviceId, latest.chatId, trimmed);
      if (body === null) {
        // Same 15 s spacing as every other request: each one pops one of the peer's OTPs.
        if (selfParticipantId && peerParticipantId)
          requestBundleRef.current(latest.chatId, selfParticipantId, peerParticipantId);
        const pin = await peerPin(latest.deviceId, latest.chatId);
        setBanner({
          kind: "warn",
          text: pin?.status === "blocked" ? Copy.chat.safetyNumberChangedBody : Copy.errors.e2eeNotReady,
        });
        throw new Error("E2EE_NOT_READY");
      }
      if (__DEV__) console.debug("[chat-send] encrypted", latest.chatId);

      const payload: SendMessagePayload = {
        chatId: latest.chatId,
        clientMessageId,
        createdAt,
        deleteTokenHash,
        bodyType: MessageBodyType.E2EE,
        body,
        ...(opts?.burnAfterReading ? { burnAfterReading: true } : {}),
      };

      if (deleteToken) {
        sessionStore.setPendingDeleteToken(clientMessageId, deleteToken, createdAt);
      }

      await socket.sendMessage(payload);

      if (__DEV__) {
        console.debug("[chat-send] ack_ok", latest.chatId);
      }
    } catch (err) {
      if (__DEV__) {
        const msg = err instanceof Error ? err.message : String(err);
        console.debug("[chat-send] failed", latest.chatId, msg);
      }
      throw err;
    }
  }

  async function deleteMessage(messageId: UUID): Promise<void> {
    const latest = sessionStore.getSnapshot();
    if (!latest.chatId) return;

    const socket = ensureSocket();
    const deleteToken = sessionStore.getDeleteTokenSync(messageId);

    if (!deleteToken) {
      throw createDeleteActionError(DeleteCapabilityErrorCode.Missing);
    }

    try {
      await socket.deleteMessage({ chatId: latest.chatId, messageId, deleteToken });
      sessionStore.applyTombstone(messageId);
    } catch (err) {
      if (isErrorPayload(err) && err.code === DeleteCapabilityErrorCode.Missing) {
        throw createDeleteActionError(DeleteCapabilityErrorCode.Missing);
      }
      throw createDeleteActionError(DELETE_ACTION_ERROR_FAILED);
    }
  }

  function retryConnection(): void {
    const currentChatId = sessionStore.getSnapshot().chatId;
    if (!currentChatId) return;
    void connectChat(currentChatId, {
      preserveScreen: true,
      fatalOnFailure: false,
    });
  }

  async function getSafetyNumber(): Promise<{ number: string; changed: boolean } | null> {
    const latest = sessionStore.getSnapshot();
    if (!latest.chatId || !latest.deviceId) return null;
    const [groups, pin] = await Promise.all([
      safetyNumber(latest.deviceId, latest.chatId),
      peerPin(latest.deviceId, latest.chatId),
    ]);
    if (!groups || !pin) return null;
    const rows = [0, 4, 8].map((i) => groups.slice(i, i + 4).join(" "));
    return { number: rows.join("\n"), changed: pin.status === "blocked" };
  }

  async function acknowledgeIdentityChange(): Promise<void> {
    const latest = sessionStore.getSnapshot();
    if (!latest.chatId || !latest.deviceId) return;
    await acknowledgePeerIdentityChange(latest.deviceId, latest.chatId);
    setBanner(null);
    if (latest.chatParticipantId) retryPendingRef.current(latest.chatId, latest.chatParticipantId);
    void runMaintainRef.current();
  }

  // Recovery/refresh checks and bundle republishing while connected (SPEC §8.4, plan M3).
  useEffect(() => {
    const maintainTimer = setInterval(() => void runMaintainRef.current(), MAINTAIN_INTERVAL_MS);
    const republishTimer = setInterval(() => {
      const snapNow = sessionStore.getSnapshot();
      if (snapNow.connectionStatus === "connected" && snapNow.chatId && snapNow.chatParticipantId)
        void publishPrekeysRef.current(snapNow.chatId, snapNow.chatParticipantId).catch(() => undefined);
    }, REPUBLISH_INTERVAL_MS);
    return () => {
      clearInterval(maintainTimer);
      clearInterval(republishTimer);
    };
  }, []);

  /**
   * Assembles the same "last REPORT_MAX_MESSAGES messages within
   * REPORT_WINDOW_MS" bundle the server expects. The server re-enforces
   * the time window itself; this pre-filter just avoids sending obviously
   * stale content. Messages with no cached plaintext (already expired /
   * purged) are silently omitted rather than erroring.
   */
  function getReportPreview(): ReportPreviewMessage[] {
    const latest = sessionStore.getSnapshot();
    const ownParticipantId = latest.chatParticipantId;
    const peerParticipantId = peerParticipantIdRef.current;
    if (!ownParticipantId) return [];

    const windowStartMs = Date.now() - REPORT_WINDOW_MS;

    const candidates = latest.messages.filter((env) => {
      const createdAtMs = Date.parse(env.createdAt);
      return Number.isFinite(createdAtMs) && createdAtMs >= windowStartMs;
    });

    const result: ReportPreviewMessage[] = [];
    for (const env of candidates.slice(-REPORT_MAX_MESSAGES)) {
      const plaintext = sessionStore.getPlaintextSync(env.messageId, env.senderDeviceId);
      if (!plaintext) continue;

      const isOwn = env.senderDeviceId === latest.deviceId;
      const senderParticipantId = isOwn ? ownParticipantId : peerParticipantId;
      if (!senderParticipantId) continue;

      result.push({
        senderParticipantId,
        plaintext,
        sentAt: env.createdAt,
        isOwn,
      });
    }

    return result;
  }

  /**
   * Submits exactly the message bundle passed in — deliberately does NOT
   * re-derive it from live state, so what the user previewed in ReportSheet
   * is guaranteed to be what gets sent (non-negotiable per the T&S doc: this
   * is voluntary disclosure, not surprise surveillance).
   */
  async function submitReport(input: {
    category: ReportCategory;
    note?: string;
    messages: ReadonlyArray<ReportPreviewMessage>;
  }): Promise<ReportBundleResponseDto | null> {
    const chatId = sessionStore.getSnapshot().chatId;
    if (!chatId || input.messages.length === 0) return null;

    try {
      return await submitReportRequest(chatId, {
        category: input.category,
        note: input.note,
        devicePlatform: getDevicePlatform(),
        messages: input.messages.map(({ senderParticipantId, plaintext, sentAt }) => ({
          senderParticipantId,
          plaintext,
          sentAt,
        })),
      });
    } catch {
      return null;
    }
  }

  /**
   * Blocking has no "person" to block — only the chat code. The local
   * write happens regardless of whether the server call succeeds, since its
   * whole purpose is to stop *this device* from ever rejoining even if the
   * freeze call itself fails or the server never learns about it.
   */
  async function blockChat(): Promise<void> {
    const latest = sessionStore.getSnapshot();
    const chatId = latest.chatId;
    const participantId = latest.chatParticipantId;
    const deviceId = latest.deviceId;

    if (chatId && participantId && deviceId) {
      try {
        await blockChatRequest(chatId, { participantId, deviceId });
      } catch {
        // Best-effort — the local block-list write below is what actually
        // guarantees this device can't rejoin, regardless of server state.
      }
    }

    if (chatId) {
      await blockChatLocally(chatId);
      if (deviceId) await forgetChat(deviceId, chatId, { dropPin: true }).catch(() => undefined);
    }

    intentionalDisconnectRef.current = true;
    pendingChatIdRef.current = null;
    clearConnectTimer();
    clearQueuedMessages();
    destroySocketClient();
    resetActiveChatTracking();
    sessionStore.clearChatState();
    navigate("start");
    setBanner({
      kind: "warn",
      text: Copy.block.completedBanner,
    });
  }

  return {
    snap,
    connectChat: (chatId: ChatId, opts?: { preserveScreen?: boolean; ttl?: ChatTtlOption }) =>
      connectChat(chatId, opts ?? {}),
    sendMessage,
    deleteMessage,
    disconnectChat,
    retryConnection,
    panicWipe,
    participantJoinedAt,
    isPeerTyping,
    peerSeenMessageId,
    sendReadReceipt: (messageId: string) => {
      const chatId = snap.chatId;
      if (!chatId) return;
      socketRef.current?.messageSeen({
        chatId,
        messageId,
        seenAt: new Date().toISOString(),
      });
    },
    typingStart: (payload: import("@brnr/contracts").TypingPayload) =>
      socketRef.current?.typingStart(payload),
    typingStop: (payload: import("@brnr/contracts").TypingPayload) =>
      socketRef.current?.typingStop(payload),
    getSafetyNumber,
    acknowledgeIdentityChange,
    getReportPreview,
    submitReport,
    blockChat,
  };
}

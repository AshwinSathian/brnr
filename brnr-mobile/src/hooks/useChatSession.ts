import {
  type ChatId,
  type ChatTtlOption,
  type DeleteCapabilityErrorCode as DeleteCapabilityErrorCodeType,
  type DeviceKeyBundleV1,
  type DeleteEnvelope,
  DeleteCapabilityErrorCode,
  DELETE_TOKEN_HASH_ALGO,
  type ErrorPayload,
  type MessageEnvelope,
  type MessageSeenPayloadV1,
  type ParticipantId,
  type ParticipantJoinedPayload,
  type PrekeyBundleRequestPayload,
  type PrekeyBundleResponsePayload,
  type ReportCategory,
  type ReportBundleResponseDto,
  type SendMessagePayload,
  type ServerHelloPayload,
  type UUID,
} from "@brnr/contracts";
import { MAX_MESSAGE_LEN, MessageBodyType, REPORT_MAX_MESSAGES, REPORT_WINDOW_MS } from "@brnr/contracts";
import { plaintextByteLenBucket } from "@brnr/crypto";
import * as Crypto from "expo-crypto";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, type AppStateStatus } from "react-native";
import * as naclUtil from "tweetnacl-util";
import type { BannerState } from "../app/types";
import { ensureFreshAccessToken } from "../auth/tokenManager";
import {
  blockChat as blockChatRequest,
  submitReport as submitReportRequest,
} from "../api/chats";
import {
  computeSafetyNumber,
  getDeviceBundle,
  getOrCreateChatParticipantId,
  getOwnIdentitySignPk,
  initDeviceIdentity,
  pinOrWarnDevice,
} from "../crypto/e2ee";
import {
  buildPrekeyBundlePublishPayload,
  buildPrekeyBundleRequestPayload,
  encryptOutgoing,
  handlePrekeyBundleResponse,
  maybeGetPeerBundleForChat,
  tryDecryptIncoming,
} from "../crypto/e2ee/session";
import { cachePeerOtp, ensureOtpPoolReplenished } from "../crypto/e2ee/otp";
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

type BundleByParticipant = Record<string, DeviceKeyBundleV1>;
const MESSAGE_FLUSH_MS = 24;
const DECRYPT_TIMEOUT_MS = 30_000;
const CONNECT_TIMEOUT_MS = 12_000;
const DELETE_TOKEN_BYTE_LEN = 32;
const DELETE_ACTION_ERROR_FAILED = "DELETE_FAILED" as const;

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
  return naclUtil.encodeBase64(Crypto.getRandomBytes(DELETE_TOKEN_BYTE_LEN));
}

async function hashDeleteToken(token: string): Promise<string> {
  if (DELETE_TOKEN_HASH_ALGO !== "sha256") {
    throw new Error("UNSUPPORTED_DELETE_TOKEN_HASH_ALGO");
  }
  return Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, token, {
    encoding: Crypto.CryptoEncoding.HEX,
  });
}

function upsertBundle(
  map: React.MutableRefObject<Record<string, BundleByParticipant>>,
  chatId: ChatId,
  participantId: ParticipantId,
  bundle: DeviceKeyBundleV1 | undefined,
): void {
  if (!bundle) return;
  const existing = map.current[chatId] ?? {};
  map.current[chatId] = {
    ...existing,
    [participantId]: bundle,
  };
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
  const rosterBundlesRef = useRef<Record<string, BundleByParticipant>>({});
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
      let participantId: ParticipantId;
      try {
        participantId = await getOrCreateChatParticipantId(chatId);
      } catch {
        handleFatalJoinFailure(Copy.errors.unableToInitChatIdentity);
        return;
      }
      sessionStore.setChatParticipantId(participantId);

      let e2eeDeviceBundle: DeviceKeyBundleV1 | undefined;
      try {
        await initDeviceIdentity();
        e2eeDeviceBundle = await getDeviceBundle();
      } catch {
        e2eeDeviceBundle = undefined;
      }

      socket.clientHello({
        accessToken: snapAfterRefresh.accessToken,
        deviceId: snapAfterRefresh.deviceId,
        chatId,
        participantId,
        since,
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
    function processIncomingE2EE(
      chatId: ChatId,
      ownParticipantId: ParticipantId,
      env: MessageEnvelope,
    ): void {
      if (env.bodyType === MessageBodyType.E2EE) {
        pendingDecryptRef.current.set(env.messageId, env);

        // After DECRYPT_TIMEOUT_MS, if still pending mark as permanently failed
        // so the UI shows "Couldn't decrypt" instead of "setting up…" forever.
        const decryptTimeoutId = setTimeout(() => {
          if (pendingDecryptRef.current.has(env.messageId)) {
            pendingDecryptRef.current.delete(env.messageId);
            sessionStore.markDecryptionFailed(env.messageId);
          }
        }, DECRYPT_TIMEOUT_MS);

        void (async () => {
          const plaintext = await tryDecryptIncoming({
            chatId,
            ownParticipantId,
            envelope: env,
            expectedPeerParticipantId: peerParticipantIdRef.current,
          });
          clearTimeout(decryptTimeoutId);
          if (plaintext !== null) {
            sessionStore.cacheDecryptedPlaintext(env.messageId, plaintext, env.createdAt);
            pendingDecryptRef.current.delete(env.messageId);
          } else {
            // Decryption returned null immediately (bad parse / wrong recipient key).
            pendingDecryptRef.current.delete(env.messageId);
            sessionStore.markDecryptionFailed(env.messageId);
          }
        })();
        return;
      }
    }

    return {
      onServerHello: (payload: ServerHelloPayload) => {
        const msgs = payload.sync.messages ?? [];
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
        if (chatIdForDecrypt && currentParticipantId) {
          void (async () => {
            const ownBundle = await getDeviceBundle();
            ensureSocket().prekeyBundlePublish(
              buildPrekeyBundlePublishPayload(
                chatIdForDecrypt,
                currentParticipantId,
                ownBundle,
              ),
            );
            // Bootstrap the one-time-prekey pool for the 4-DH X3DH upgrade
            // (Phase 3). Best-effort: a no-op when the pool is already
            // healthy, otherwise publishes a fresh batch.
            void ensureOtpPoolReplenished(
              chatIdForDecrypt,
              currentParticipantId,
              (_event, payload) => ensureSocket().oneTimePrekeysPublish(payload),
            );
            if (peerParticipantId) {
              ensureSocket().prekeyBundleRequest(
                buildPrekeyBundleRequestPayload(
                  chatIdForDecrypt,
                  currentParticipantId,
                  peerParticipantId,
                ),
              );
            }
          })();

          for (const msg of msgs) {
            processIncomingE2EE(chatIdForDecrypt, currentParticipantId, msg);
          }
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
          void ensureOtpPoolReplenished(
            snapNow.chatId,
            snapNow.chatParticipantId,
            (_event, payload) => ensureSocket().oneTimePrekeysPublish(payload),
          );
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

        void (async () => {
          const bundle = await getDeviceBundle();
          ensureSocket().prekeyBundlePublish(
            buildPrekeyBundlePublishPayload(currentChatId, ownParticipantId, bundle),
          );
        })();
      },

      onPrekeyBundleResponse: (payload: PrekeyBundleResponsePayload) => {
        const snapNow = sessionStore.getSnapshot();
        const currentChatId = snapNow.chatId;
        const ownParticipantId = snapNow.chatParticipantId;
        if (!currentChatId || payload.chatId !== currentChatId) return;
        if (!ownParticipantId || payload.requesterParticipantId !== ownParticipantId) return;

        void (async () => {
          await handlePrekeyBundleResponse(payload);
          if (!payload.found || !payload.bundle) return;
          upsertBundle(
            rosterBundlesRef,
            currentChatId,
            payload.targetParticipantId,
            payload.bundle,
          );
          // Cache the peer's one-time prekey (if the server had one) so the
          // next fresh v3 session with this device folds it into a 4-DH
          // handshake instead of falling back to 3-DH.
          cachePeerOtp(
            payload.bundle.deviceId,
            payload.otpPubKeyB64 && payload.otpKeyId
              ? { otpKeyId: payload.otpKeyId, otpPubKeyB64: payload.otpPubKeyB64 }
              : null,
          );
          const pinResult = await pinOrWarnDevice(
            currentChatId,
            payload.targetParticipantId,
            payload.bundle,
          );
          if (!pinResult.ok && pinResult.warning) {
            setBanner({ kind: "error", text: pinResult.warning });
          }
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

      const selfParticipantId = latest.chatParticipantId;
      const peerParticipantId = peerParticipantIdRef.current;
      const peerBundle =
        latest.chatId && peerParticipantId
          ? await maybeGetPeerBundleForChat(latest.chatId, peerParticipantId)
          : null;
      if (!peerBundle && selfParticipantId && peerParticipantId) {
        ensureSocket().prekeyBundleRequest(
          buildPrekeyBundleRequestPayload(
            latest.chatId,
            selfParticipantId,
            peerParticipantId,
          ),
        );
      }

      // encryptOutgoing reuses an already-established session when one
      // exists, or bootstraps a fresh one from the peer bundle otherwise.
      const canEncrypt = Boolean(selfParticipantId && peerParticipantId && peerBundle);
      let outgoingBodyType: MessageBodyType = MessageBodyType.Plaintext;
      let outgoingBody = trimmed;
      let outgoingLenBucket = plaintextByteLenBucket(trimmed);

      if (canEncrypt && selfParticipantId && peerParticipantId && peerBundle) {
        try {
          const encrypted = await encryptOutgoing({
            chatId: latest.chatId,
            plaintext: trimmed,
            selfParticipantId,
            peerParticipantId,
            peerBundle,
            clientMessageId,
          });
          outgoingBodyType = encrypted.bodyType;
          outgoingBody = encrypted.body;
          outgoingLenBucket = encrypted.plaintextLenBucket;
          if (__DEV__) {
            console.debug(
              "[chat-send] encrypted",
              latest.chatId,
              encrypted.bodyType,
            );
          }
        } catch (encryptErr) {
          if (__DEV__) {
            const msg =
              encryptErr instanceof Error ? encryptErr.message : String(encryptErr);
            console.debug("[chat-send] e2ee_encrypt_failed", latest.chatId, msg);
          }
          // Encryption failed unexpectedly — block the send rather than
          // transmitting plaintext in a session that should be encrypted.
          setBanner({ kind: "warn", text: Copy.errors.e2eeEncryptFailed });
          throw new Error("E2EE_ENCRYPT_FAILED");
        }
      } else if (peerParticipantId) {
        // Both participants are present but the encryption session is not yet
        // established (peer bundle not yet exchanged). Block the send so we
        // never silently downgrade to plaintext mid-session.
        if (__DEV__) {
          console.debug("[chat-send] e2ee_not_ready_blocked", latest.chatId);
        }
        setBanner({ kind: "warn", text: Copy.errors.e2eeNotReady });
        throw new Error("E2EE_NOT_READY");
      } else if (__DEV__) {
        // No peer yet — first message before the other party has joined.
        // Plaintext is acceptable here; the peer will decrypt from history once
        // E2EE is established.
        console.debug("[chat-send] no_peer_yet_plaintext_ok", latest.chatId);
      }

      const payload: SendMessagePayload = {
        chatId: latest.chatId,
        clientMessageId,
        createdAt,
        deleteTokenHash,
        plaintextLenBucket: outgoingLenBucket,
        bodyType: outgoingBodyType,
        body: outgoingBody,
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
    const chatId = latest.chatId;
    const peerParticipantId = peerParticipantIdRef.current;
    if (!chatId || !peerParticipantId) return null;

    const [ownKey, peerBundle] = await Promise.all([
      getOwnIdentitySignPk(),
      maybeGetPeerBundleForChat(chatId, peerParticipantId),
    ]);
    if (!ownKey || !peerBundle?.identitySignPkB64) return null;

    const number = await computeSafetyNumber(ownKey, peerBundle.identitySignPkB64);

    // Check if the peer's identity changed since we first pinned it
    const pinsRaw = await import("expo-secure-store").then((m) =>
      m.getItemAsync(`brnr.e2ee.pins.${chatId}`),
    );
    let changed = false;
    if (pinsRaw) {
      try {
        const pins = JSON.parse(pinsRaw) as { pins: Record<string, { status?: string }> };
        const pin = pins.pins[peerParticipantId];
        changed = pin?.status === "identity_changed";
      } catch {
        // ignore parse errors
      }
    }

    return { number, changed };
  }

  /**
   * Assembles the same "last REPORT_MAX_MESSAGES messages within
   * REPORT_WINDOW_MS" bundle the server expects — see
   * docs/relaunch/02-trust-safety-compliance.md §3.1. The server re-enforces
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
      const plaintext = sessionStore.getPlaintextSync(env.messageId);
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
    getReportPreview,
    submitReport,
    blockChat,
  };
}

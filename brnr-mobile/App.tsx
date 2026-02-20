import {
  type ChatId,
  type DeleteCapabilityErrorCode as DeleteCapabilityErrorCodeType,
  type DeviceKeyBundleV1,
  type DeleteEnvelope,
  DeleteCapabilityErrorCode,
  DELETE_TOKEN_HASH_ALGO,
  type ErrorPayload,
  type MessageEnvelope,
  type ParticipantId,
  type PrekeyBundleRequestPayloadV2,
  type PrekeyBundleResponsePayloadV2,
  type SendMessagePayload,
  type ServerHelloPayload,
  type UUID,
} from "@brnr/contracts";
import { getLenBucket, MAX_MESSAGE_LEN, MessageBodyType } from "@brnr/contracts";
import * as Crypto from "expo-crypto";
import {
  OpenSans_400Regular,
  OpenSans_600SemiBold,
  OpenSans_700Bold,
  OpenSans_800ExtraBold,
} from "@expo-google-fonts/open-sans";
import { useFonts } from "expo-font";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, type AppStateStatus } from "react-native";
import * as naclUtil from "tweetnacl-util";
import { AppView } from "./src/app/AppView";
import type { Screen } from "./src/app/types";
import { ensureFreshAccessToken } from "./src/auth/tokenManager";
import {
  getOrCreateChatParticipantId,
  initDeviceIdentity,
  pinOrWarnDevice,
} from "./src/crypto/e2ee";
import { ensureNaclPrng } from "./src/crypto/e2ee/prng";
import {
  buildPrekeyBundlePublishPayload,
  buildPrekeyBundleRequestPayload,
  encryptOutgoingV2,
  getDeviceBundleV2,
  handlePrekeyBundleResponse,
  maybeGetPeerBundleForChat,
  supportsE2EEv2,
  tryDecryptIncomingV2,
} from "./src/crypto/e2ee/v2";
import { useAppBootstrap } from "./src/hooks/useAppBootstrap";
import { useCaptureProtection } from "./src/hooks/useCaptureProtection";
import { usePanicWipe } from "./src/hooks/usePanicWipe";
import {
  DEFAULT_HAPTICS_ENABLED,
  DEFAULT_SOUNDS_ENABLED,
  DEFAULT_THEME_MODE,
  loadPreferences,
  setHapticsEnabled,
  setOnboardingCompleted,
  setSoundsEnabled,
  setThemeMode,
  type ThemeMode,
} from "./src/state/preferences";
import { computeSinceISO, sessionStore } from "./src/state/session";
import { AppThemeProvider } from "./src/theme/AppThemeContext";
import { setFeedbackPrefs } from "./src/utils/feedback";
import { registerWakePushHandler } from "./src/utils/notifications";
import { setSoundPrefs, sound } from "./src/utils/sound";
import { createChatSocket, type ChatSocketClient } from "./src/ws/chat";

ensureNaclPrng();

type ConnectChatOptions = Readonly<{
  preserveScreen?: boolean;
  fatalOnFailure?: boolean;
  skipUnauthReset?: boolean;
}>;

type BundleByParticipant = Record<string, DeviceKeyBundleV1>;
const MESSAGE_FLUSH_MS = 24;
const CONNECT_TIMEOUT_MS = 12_000;
const DELETE_TOKEN_BYTE_LEN = 32;
const DELETE_ACTION_ERROR_FAILED = "DELETE_FAILED" as const;

type DeleteActionError = Readonly<{
  code: DeleteCapabilityErrorCodeType | typeof DELETE_ACTION_ERROR_FAILED;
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

export default function App(): React.ReactElement {
  const [fontsLoaded] = useFonts({
    OpenSans_400Regular,
    OpenSans_600SemiBold,
    OpenSans_700Bold,
    OpenSans_800ExtraBold,
  });

  const { bootstrapState, banner, runBootstrap, setBanner } = useAppBootstrap();

  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [themeMode, setThemeModeState] = useState<ThemeMode>(DEFAULT_THEME_MODE);
  const [onboardingCompleted, setOnboardingCompletedState] = useState(false);
  const [hapticsEnabled, setHapticsEnabledState] = useState(
    DEFAULT_HAPTICS_ENABLED,
  );
  const [soundsEnabled, setSoundsEnabledState] = useState(DEFAULT_SOUNDS_ENABLED);

  const [screen, setScreen] = useState<Screen>("onboarding");
  const [onboardingInfoMode, setOnboardingInfoMode] = useState(false);
  const settingsReturnScreenRef = useRef<"start" | "chat">("start");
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
  const prevConnectionStatusRef = useRef(snap.connectionStatus);
  useEffect(
    () => sessionStore.subscribe(() => setSnap(sessionStore.getSnapshot())),
    [],
  );

  useEffect(() => {
    let mounted = true;

    void (async () => {
      const prefs = await loadPreferences();
      if (!mounted) return;
      setThemeModeState(prefs.themeMode);
      setOnboardingCompletedState(prefs.onboardingCompleted);
      setHapticsEnabledState(prefs.hapticsEnabled);
      setSoundsEnabledState(prefs.soundsEnabled);
      setFeedbackPrefs({ hapticsEnabled: prefs.hapticsEnabled });
      setSoundPrefs({ soundsEnabled: prefs.soundsEnabled });
      setOnboardingInfoMode(false);
      setScreen(prefs.onboardingCompleted ? "start" : "onboarding");
      setSettingsLoaded(true);
    })();

    return () => {
      mounted = false;
    };
  }, []);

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

  function handleOpenOnboardingInfo(): void {
    setOnboardingInfoMode(true);
    setScreen("onboarding");
  }

  function handleExitOnboardingInfo(): void {
    setOnboardingInfoMode(false);
    setScreen("start");
  }

  async function handleCompleteOnboarding(): Promise<void> {
    setOnboardingCompletedState(true);
    setOnboardingInfoMode(false);
    setScreen("start");
    try {
      await setOnboardingCompleted(true);
    } catch {
      // ignore persistence failures
    }
  }

  async function handleResetOnboarding(): Promise<void> {
    setOnboardingCompletedState(false);
    setOnboardingInfoMode(false);
    setScreen("onboarding");
    try {
      await setOnboardingCompleted(false);
    } catch {
      // ignore persistence failures
    }
  }

  async function handleThemeModeChange(mode: ThemeMode): Promise<void> {
    setThemeModeState(mode);
    try {
      await setThemeMode(mode);
    } catch {
      // ignore persistence failures
    }
  }

  async function handleHapticsEnabledChange(enabled: boolean): Promise<void> {
    setHapticsEnabledState(enabled);
    setFeedbackPrefs({ hapticsEnabled: enabled });
    try {
      await setHapticsEnabled(enabled);
    } catch {
      // ignore persistence failures
    }
  }

  async function handleSoundsEnabledChange(enabled: boolean): Promise<void> {
    setSoundsEnabledState(enabled);
    setSoundPrefs({ soundsEnabled: enabled });
    try {
      await setSoundsEnabled(enabled);
    } catch {
      // ignore persistence failures
    }
  }

  useEffect(() => {
    setSoundPrefs({ soundsEnabled });
    if (soundsEnabled) {
      sound.preload();
    }
  }, [soundsEnabled]);

  useEffect(() => {
    const prev = prevConnectionStatusRef.current;
    if (snap.connectionStatus === "connected" && prev !== "connected") {
      sound.playJoinChime();
    }
    prevConnectionStatusRef.current = snap.connectionStatus;
  }, [snap.connectionStatus]);

  function openSettings(from: "start" | "chat"): void {
    settingsReturnScreenRef.current = from;
    setScreen("settings");
  }

  function closeSettings(): void {
    setScreen(settingsReturnScreenRef.current);
  }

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
    setScreen("start");
    resetActiveChatTracking();
  }

  async function connectChat(
    chatId: ChatId,
    opts: ConnectChatOptions = {},
  ): Promise<void> {
    try {
      const latest = sessionStore.getSnapshot();
      if (!latest.deviceId) {
        setBanner({
          kind: "warn",
          text: "Still initializing. Tap Retry to continue.",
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
        text: opts.preserveScreen ? "Reconnecting..." : "Connecting...",
      });

      const refreshResult = await ensureFreshAccessToken({ minTtlMs: 60_000 });
      const snapAfterRefresh = sessionStore.getSnapshot();

      if (!snapAfterRefresh.accessToken || !snapAfterRefresh.deviceId) {
        handleFatalJoinFailure("Session unavailable. Try again.");
        return;
      }

      if (!refreshResult.ok) {
        setBanner({
          kind: "warn",
          text: "Session refresh failed. Retrying with current token...",
        });
      }

      const socket = ensureSocket();
      const since = computeSinceISO(snapAfterRefresh.messages);
      let participantId: ParticipantId;
      try {
        participantId = await getOrCreateChatParticipantId(chatId);
      } catch {
        handleFatalJoinFailure("Unable to initialize chat identity. Try again.");
        return;
      }
      sessionStore.setChatParticipantId(participantId);

      let e2eeDeviceBundle: DeviceKeyBundleV1 | undefined;
      try {
        await initDeviceIdentity();
        e2eeDeviceBundle = await getDeviceBundleV2();
      } catch {
        // Do not block chat join if local E2EE identity bootstrap fails.
        e2eeDeviceBundle = undefined;
      }

      socket.clientHello({
        accessToken: snapAfterRefresh.accessToken,
        deviceId: snapAfterRefresh.deviceId,
        chatId,
        participantId,
        since,
        e2eeDeviceBundle,
      });

      socket.connect();

      if (opts.preserveScreen || hasEverConnectedForThisChatRef.current) {
        setScreen("chat");
      } else {
        setScreen("start");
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
          handleFatalJoinFailure("Connection timed out. Try again.");
          return;
        }

        pendingChatIdRef.current = null;
        sessionStore.setConnectionStatus("error");
        setBanner({
          kind: "error",
          text: "Reconnection timed out. Tap Retry or disconnect.",
        });
      }, CONNECT_TIMEOUT_MS);
    } catch (err) {
      if (__DEV__) {
        const msg = err instanceof Error ? err.message : String(err);
        console.debug("[chat-connect] failed", msg);
      }
      const message =
        err instanceof Error && err.message
          ? `Connection failed: ${err.message}`
          : "Connection failed. Try again.";
      handleFatalJoinFailure(message);
    }
  }

  connectChatRef.current = connectChat;

  async function reconnectAfterUnauth(chatId: ChatId): Promise<void> {
    const refreshResult = await ensureFreshAccessToken({ minTtlMs: 60_000 });

    if (!refreshResult.ok) {
      if (shouldTreatAsFatalFailure()) {
        handleFatalJoinFailure("Authentication failed. Try again.");
      } else {
        sessionStore.setConnectionStatus("error");
        setBanner({ kind: "error", text: "Session refresh failed." });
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
      setScreen("start");
      setBanner({
        kind: "warn",
        text: "Panic wipe completed. Session cleared.",
      });
      runBootstrap({ clearBanner: false });
    },
  });

  useCaptureProtection({
    enabled: settingsLoaded && screen === "chat" && onboardingCompleted,
    onScreenshot: () => {
      setBanner({ kind: "warn", text: "Screenshot detected." });
    },
  });

  const handlers = useMemo(() => {
    function processIncomingE2EE(
      chatId: ChatId,
      ownParticipantId: ParticipantId,
      env: MessageEnvelope,
    ): void {
      if (env.bodyType === MessageBodyType.E2EEv2) {
        pendingDecryptRef.current.set(env.messageId, env);
        void (async () => {
          const plaintext = await tryDecryptIncomingV2({
            chatId,
            ownParticipantId,
            envelope: env,
          });
          if (plaintext !== null) {
            sessionStore.cacheDecryptedPlaintext(env.messageId, plaintext, env.createdAt);
            pendingDecryptRef.current.delete(env.messageId);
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
            const ownBundle = await getDeviceBundleV2();
            ensureSocket().prekeyBundlePublish(
              buildPrekeyBundlePublishPayload(
                chatIdForDecrypt,
                currentParticipantId,
                ownBundle,
              ),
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
        setScreen("chat");

        clearConnectTimer();
      },

      onMessageDeleted: (payload: DeleteEnvelope) => {
        sessionStore.applyTombstone(payload.messageId);
        pendingDecryptRef.current.delete(payload.messageId);
        seenMessageIdsRef.current.delete(payload.messageId);
        messageQueueRef.current.delete(payload.messageId);
      },

      onError: (payload: ErrorPayload) => {
        if (payload.code === "CHAT_WIPED") {
          pendingChatIdRef.current = null;
          clearConnectTimer();
          clearQueuedMessages();
          destroySocketClient();
          resetActiveChatTracking();
          sessionStore.clearChatState();
          setBanner({
            kind: "warn",
            text: "This chat was wiped and cannot be rejoined.",
          });
          setScreen("start");
          return;
        }

        if (payload.code === "UNAUTHENTICATED") {
          const reconnectChatId =
            pendingChatIdRef.current ?? sessionStore.getSnapshot().chatId;
          if (!reconnectChatId) {
            sessionStore.setConnectionStatus("error");
            setBanner({ kind: "error", text: "Authentication failed." });
            return;
          }

          if (unauthRetryAttemptedRef.current) {
            if (shouldTreatAsFatalFailure()) {
              handleFatalJoinFailure("Authentication failed. Try again.");
            } else {
              sessionStore.setConnectionStatus("error");
              setBanner({ kind: "error", text: "Authentication failed." });
            }
            return;
          }

          unauthRetryAttemptedRef.current = true;
          void reconnectAfterUnauth(reconnectChatId);
          return;
        }

        const msg =
          payload.code === "RATE_LIMITED"
            ? "You're doing that too fast. Try again."
            : payload.message || "Connection failed. Try again.";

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
      },

      onPrekeyBundleRequest: (payload: PrekeyBundleRequestPayloadV2) => {
        const snapNow = sessionStore.getSnapshot();
        const currentChatId = snapNow.chatId;
        const ownParticipantId = snapNow.chatParticipantId;
        if (!currentChatId || payload.chatId !== currentChatId) return;
        if (!ownParticipantId || payload.targetParticipantId !== ownParticipantId) return;

        void (async () => {
          const bundle = await getDeviceBundleV2();
          ensureSocket().prekeyBundlePublish(
            buildPrekeyBundlePublishPayload(currentChatId, ownParticipantId, bundle),
          );
        })();
      },

      onPrekeyBundleResponse: (payload: PrekeyBundleResponsePayloadV2) => {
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
          await pinOrWarnDevice(
            currentChatId,
            payload.targetParticipantId,
            payload.bundle,
          );
        })();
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
          text: "This chat was wiped and cannot be rejoined.",
        });
        setScreen("start");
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
          handleFatalJoinFailure("Connection failed. Try again.");
          return;
        }

        if (sessionStore.getSnapshot().chatId) {
          setBanner({ kind: "warn", text: "Disconnected. Tap Retry to reconnect." });
        }
      },
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [destroySocketClient, runBootstrap, setBanner, setScreen]);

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
    setScreen("start");
  }

  async function sendMessage(
    text: string,
    clientMessageId: UUID,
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
      const ownBundle = await getDeviceBundleV2();
      if (!peerBundle && selfParticipantId && peerParticipantId) {
        ensureSocket().prekeyBundleRequest(
          buildPrekeyBundleRequestPayload(
            latest.chatId,
            selfParticipantId,
            peerParticipantId,
          ),
        );
      }

      const canUseV2 = Boolean(
        selfParticipantId &&
          peerParticipantId &&
          supportsE2EEv2(ownBundle) &&
          supportsE2EEv2(peerBundle),
      );
      const plaintextLenBucket = getLenBucket(trimmed.length);
      let outgoingBodyType: MessageBodyType = MessageBodyType.Plaintext;
      let outgoingBody = trimmed;
      let outgoingLenBucket = plaintextLenBucket;

      if (canUseV2 && selfParticipantId && peerParticipantId && peerBundle) {
        try {
          const encrypted = await encryptOutgoingV2({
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
            console.debug("[chat-send] e2ee_fallback_plaintext", latest.chatId, msg);
          }
        }
      } else if (__DEV__) {
        console.debug("[chat-send] peer_not_ready_fallback_plaintext", latest.chatId);
      }

      const payload: SendMessagePayload = {
        chatId: latest.chatId,
        clientMessageId,
        createdAt,
        deleteTokenHash,
        plaintextLenBucket: outgoingLenBucket,
        bodyType: outgoingBodyType,
        body: outgoingBody,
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

  return (
    <AppThemeProvider
      mode={themeMode}
      setMode={(mode) => {
        void handleThemeModeChange(mode);
      }}
    >
      <AppView
        banner={banner}
        bootstrapState={bootstrapState}
        fontsLoaded={fontsLoaded}
        screen={screen}
        onboardingInfoMode={onboardingInfoMode}
        snap={snap}
        retryBootstrap={runBootstrap}
        onBannerDismiss={() => setBanner(null)}
        onConnect={(chatId) => void connectChat(chatId)}
        onSend={(text, clientMessageId) => sendMessage(text, clientMessageId)}
        onDelete={(id) => deleteMessage(id)}
        onDisconnect={() => void disconnectChat()}
        onPanicWipe={panicWipe}
        onRetryConnection={retryConnection}
        onOpenOnboardingInfo={handleOpenOnboardingInfo}
        onCompleteOnboarding={() => void handleCompleteOnboarding()}
        onSkipOnboarding={() => void handleCompleteOnboarding()}
        onExitOnboardingInfo={handleExitOnboardingInfo}
        onOpenSettingsFromStart={() => openSettings("start")}
        onOpenSettingsFromChat={() => openSettings("chat")}
        onCloseSettings={closeSettings}
        onThemeModeChange={(mode) => void handleThemeModeChange(mode)}
        themeMode={themeMode}
        hapticsEnabled={hapticsEnabled}
        soundsEnabled={soundsEnabled}
        onHapticsEnabledChange={(enabled) => void handleHapticsEnabledChange(enabled)}
        onSoundsEnabledChange={(enabled) => void handleSoundsEnabledChange(enabled)}
        onResetOnboarding={() => void handleResetOnboarding()}
      />
    </AppThemeProvider>
  );
}

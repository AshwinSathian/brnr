import type {
  DeleteEnvelope,
  ErrorPayload,
  MessageEnvelope,
  ServerHelloPayload,
  UUID,
} from "@brnr/contracts";
import { MAX_MESSAGE_LEN, MessageBodyType } from "@brnr/contracts";
import {
  OpenSans_400Regular,
  OpenSans_600SemiBold,
  OpenSans_700Bold,
  OpenSans_800ExtraBold,
} from "@expo-google-fonts/open-sans";
import { useFonts } from "expo-font";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { AppState, type AppStateStatus } from "react-native";
import { AppView } from "./src/app/AppView";
import type { Screen } from "./src/app/types";
import { ensureFreshAccessToken } from "./src/auth/tokenManager";
import { useAppBootstrap } from "./src/hooks/useAppBootstrap";
import { useCaptureProtection } from "./src/hooks/useCaptureProtection";
import { usePanicWipe } from "./src/hooks/usePanicWipe";
import { computeSinceISO, sessionStore } from "./src/state/session";
import { createChatSocket, type ChatSocketClient } from "./src/ws/chat";

type ConnectChatOptions = Readonly<{
  preserveScreen?: boolean;
  fatalOnFailure?: boolean;
  skipUnauthReset?: boolean;
}>;

export default function App(): React.ReactElement {
  const [fontsLoaded] = useFonts({
    OpenSans_400Regular,
    OpenSans_600SemiBold,
    OpenSans_700Bold,
    OpenSans_800ExtraBold,
  });

  const { bootstrapState, banner, runBootstrap, setBanner } = useAppBootstrap();

  const [screen, setScreen] = useState<Screen>("start");
  const connectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingChatIdRef = useRef<UUID | null>(null);
  const intentionalDisconnectRef = useRef(false);
  const wasBackgroundedRef = useRef(false);
  const activeChatIdRef = useRef<UUID | null>(null);
  const hasEverConnectedForThisChatRef = useRef(false);
  const unauthRetryAttemptedRef = useRef(false);
  const appStateRef = useRef<AppStateStatus>(AppState.currentState);

  const [snap, setSnap] = useState(() => sessionStore.getSnapshot());
  useEffect(
    () => sessionStore.subscribe(() => setSnap(sessionStore.getSnapshot())),
    [],
  );

  const socketRef = useRef<ChatSocketClient | null>(null);

  function clearConnectTimer(): void {
    if (connectTimerRef.current) {
      clearTimeout(connectTimerRef.current);
      connectTimerRef.current = null;
    }
  }

  function resetActiveChatTracking(): void {
    activeChatIdRef.current = null;
    hasEverConnectedForThisChatRef.current = false;
    unauthRetryAttemptedRef.current = false;
  }

  function shouldTreatAsFatalFailure(fatalOnFailure?: boolean): boolean {
    if (fatalOnFailure !== undefined) return fatalOnFailure;
    return !hasEverConnectedForThisChatRef.current;
  }

  function handleFatalJoinFailure(message: string): void {
    clearConnectTimer();
    pendingChatIdRef.current = null;
    sessionStore.setChatId(null);
    sessionStore.setConnectionStatus("error");
    setBanner({ kind: "error", text: message });
    setScreen("start");
    resetActiveChatTracking();
  }

  async function connectChat(
    chatId: string,
    opts: ConnectChatOptions = {},
  ): Promise<void> {
    const latest = sessionStore.getSnapshot();
    if (!latest.deviceId) {
      setBanner({ kind: "warn", text: "Still initializing. Try again." });
      return;
    }

    const chatIdAsUuid = chatId as UUID;

    if (activeChatIdRef.current !== chatIdAsUuid) {
      activeChatIdRef.current = chatIdAsUuid;
      hasEverConnectedForThisChatRef.current = false;
      unauthRetryAttemptedRef.current = false;
    }

    if (!opts.skipUnauthReset) {
      unauthRetryAttemptedRef.current = false;
    }

    clearConnectTimer();

    pendingChatIdRef.current = chatIdAsUuid;
    intentionalDisconnectRef.current = false;

    sessionStore.setChatId(chatIdAsUuid);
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

    socket.clientHello({
      accessToken: snapAfterRefresh.accessToken,
      deviceId: snapAfterRefresh.deviceId,
      chatId: chatIdAsUuid,
      since,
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
      if (pendingChatIdRef.current !== chatIdAsUuid) return;

      try {
        socketRef.current?.disconnect();
      } catch {
        // ignore
      }

      if (shouldTreatAsFatalFailure(opts.fatalOnFailure)) {
        handleFatalJoinFailure("Connection failed. Try again.");
        return;
      }

      pendingChatIdRef.current = null;
      sessionStore.setConnectionStatus("error");
      setBanner({ kind: "error", text: "Reconnection failed. Try again." });
    }, 7000);
  }

  async function reconnectAfterUnauth(chatId: UUID): Promise<void> {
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

  const panicWipe = usePanicWipe({
    socketRef,
    onAfterWipe: () => {
      pendingChatIdRef.current = null;
      clearConnectTimer();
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
    enabled: true,
    onScreenshot: () => {
      setBanner({ kind: "warn", text: "Screenshot detected." });
    },
  });

  const handlers = useMemo(() => {
    return {
      onServerHello: (payload: ServerHelloPayload) => {
        const msgs = payload.sync.messages ?? [];
        const tombs = payload.sync.tombstones ?? [];

        sessionStore.setMessages(msgs);

        for (const t of tombs) {
          sessionStore.applyTombstone(t.messageId);
        }

        const currentChatId =
          sessionStore.getSnapshot().chatId ?? pendingChatIdRef.current;
        if (currentChatId) {
          activeChatIdRef.current = currentChatId;
          hasEverConnectedForThisChatRef.current = true;
        }

        pendingChatIdRef.current = null;
        unauthRetryAttemptedRef.current = false;

        sessionStore.setConnectionStatus("connected");
        setBanner(null);
        setScreen("chat");

        clearConnectTimer();
      },

      onMessageDeleted: (payload: DeleteEnvelope) => {
        sessionStore.applyTombstone(payload.messageId);
      },

      onError: (payload: ErrorPayload) => {
        if (payload.code === "CHAT_WIPED") {
          pendingChatIdRef.current = null;
          clearConnectTimer();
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
        sessionStore.upsertMessage(env);
      },

      onChatWiped: () => {
        pendingChatIdRef.current = null;
        clearConnectTimer();
        resetActiveChatTracking();
        sessionStore.clearChatState();
        setBanner({
          kind: "warn",
          text: "This chat was wiped and cannot be rejoined.",
        });
        setScreen("start");
      },

      onConnect: () => {
        sessionStore.setConnectionStatus("connecting");
      },

      onDisconnect: () => {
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
          setBanner({ kind: "warn", text: "Disconnected." });
        }
      },
    };
  }, [setBanner, setScreen]);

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
  }, []);

  async function disconnectChat(): Promise<void> {
    intentionalDisconnectRef.current = true;
    pendingChatIdRef.current = null;
    clearConnectTimer();
    resetActiveChatTracking();

    try {
      socketRef.current?.disconnect();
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

    const payload = {
      chatId: latest.chatId,
      clientMessageId,
      createdAt: new Date().toISOString(),
      plaintextLen: trimmed.length,
      bodyType: MessageBodyType.Plaintext,
      body: trimmed,
    } as const;

    await socket.sendMessage(payload);
  }

  async function deleteMessage(messageId: UUID): Promise<void> {
    const latest = sessionStore.getSnapshot();
    if (!latest.chatId) return;

    const socket = ensureSocket();

    try {
      await socket.deleteMessage({ chatId: latest.chatId, messageId });
      sessionStore.applyTombstone(messageId);
    } catch {
      setBanner({ kind: "error", text: "Delete failed." });
    }
  }

  return (
    <AppView
      banner={banner}
      bootstrapState={bootstrapState}
      fontsLoaded={fontsLoaded}
      screen={screen}
      snap={snap}
      retryBootstrap={runBootstrap}
      onBannerDismiss={() => setBanner(null)}
      onConnect={(chatId) => void connectChat(chatId)}
      onSend={(text, clientMessageId) => sendMessage(text, clientMessageId)}
      onDelete={(id) => deleteMessage(id)}
      onDisconnect={() => void disconnectChat()}
      onPanicWipe={panicWipe}
    />
  );
}

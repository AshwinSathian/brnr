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
import React, {
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createChatSocket, type ChatSocketClient } from "./src/ws/chat";
import { computeSinceISO, sessionStore } from "./src/state/session";
import { useCaptureProtection } from "./src/hooks/useCaptureProtection";
import { usePanicWipe } from "./src/hooks/usePanicWipe";
import { useAppBootstrap } from "./src/hooks/useAppBootstrap";
import { AppView } from "./src/app/AppView";
import type { Screen } from "./src/app/types";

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

  const [snap, setSnap] = useState(() => sessionStore.getSnapshot());
  useEffect(
    () => sessionStore.subscribe(() => setSnap(sessionStore.getSnapshot())),
    [],
  );

  const socketRef = useRef<ChatSocketClient | null>(null);

  const panicWipe = usePanicWipe({
    socketRef,
    onAfterWipe: () => {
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

        sessionStore.setConnectionStatus("connected");
        setBanner(null);

        if (pendingChatIdRef.current) {
          setScreen("chat");
        }

        if (connectTimerRef.current) {
          clearTimeout(connectTimerRef.current);
          connectTimerRef.current = null;
        }
      },

      onMessageDeleted: (payload: DeleteEnvelope) => {
        sessionStore.applyTombstone(payload.messageId);
      },

      onError: (payload: ErrorPayload) => {
        if (payload.code === "CHAT_WIPED") {
          pendingChatIdRef.current = null;
          if (connectTimerRef.current) {
            clearTimeout(connectTimerRef.current);
            connectTimerRef.current = null;
          }
          sessionStore.clearChatState();
          setBanner({
            kind: "warn",
            text: "This chat was wiped and cannot be rejoined.",
          });
          setScreen("start");
          return;
        }

        const msg =
          payload.code === "RATE_LIMITED"
            ? "You're doing that too fast. Try again."
            : payload.message || "Connection failed. Try again.";

        setBanner({ kind: "error", text: msg });
        sessionStore.setConnectionStatus("error");

        if (connectTimerRef.current) {
          clearTimeout(connectTimerRef.current);
          connectTimerRef.current = null;
        }

        try {
          socketRef.current?.disconnect();
        } catch {
          // ignore
        }

        if (!intentionalDisconnectRef.current) {
          pendingChatIdRef.current = null;
          sessionStore.setChatId(null);
          setScreen("start");
        }
      },

      onMessageCreated: (env: MessageEnvelope) => {
        sessionStore.upsertMessage(env);
      },

      onChatWiped: () => {
        pendingChatIdRef.current = null;
        if (connectTimerRef.current) {
          clearTimeout(connectTimerRef.current);
          connectTimerRef.current = null;
        }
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

        if (connectTimerRef.current) {
          clearTimeout(connectTimerRef.current);
          connectTimerRef.current = null;
        }

        if (!intentionalDisconnectRef.current && pendingChatIdRef.current) {
          pendingChatIdRef.current = null;
          sessionStore.setChatId(null);
          setBanner({ kind: "error", text: "Connection failed. Try again." });
          setScreen("start");
        }

        intentionalDisconnectRef.current = false;
      },
    };
  }, [setBanner, setScreen]);

  function ensureSocket(): ChatSocketClient {
    if (!socketRef.current) {
      socketRef.current = createChatSocket(handlers);
    }
    return socketRef.current;
  }

  async function connectChat(chatId: string): Promise<void> {
    const latest = sessionStore.getSnapshot();
    if (!latest.deviceId || !latest.accessToken) {
      setBanner({ kind: "warn", text: "Still initializing. Try again." });
      return;
    }

    if (connectTimerRef.current) {
      clearTimeout(connectTimerRef.current);
      connectTimerRef.current = null;
    }

    pendingChatIdRef.current = chatId as UUID;
    intentionalDisconnectRef.current = false;

    sessionStore.setChatId(chatId);
    sessionStore.setConnectionStatus("connecting");
    setBanner({ kind: "info", text: "Connecting..." });

    const socket = ensureSocket();
    socket.connect();

    const since = computeSinceISO(latest.messages);

    socket.clientHello({
      accessToken: latest.accessToken,
      deviceId: latest.deviceId,
      chatId,
      since,
    });

    setScreen("start");

    connectTimerRef.current = setTimeout(() => {
      const snapNow = sessionStore.getSnapshot();
      if (snapNow.connectionStatus === "connected") return;
      if (pendingChatIdRef.current !== (chatId as UUID)) return;

      try {
        socketRef.current?.disconnect();
      } catch {
        // ignore
      }

      pendingChatIdRef.current = null;
      sessionStore.setChatId(null);
      sessionStore.setConnectionStatus("error");
      setBanner({ kind: "error", text: "Connection failed. Try again." });
      setScreen("start");
    }, 7000);
  }

  async function disconnectChat(): Promise<void> {
    intentionalDisconnectRef.current = true;
    pendingChatIdRef.current = null;

    if (connectTimerRef.current) {
      clearTimeout(connectTimerRef.current);
      connectTimerRef.current = null;
    }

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

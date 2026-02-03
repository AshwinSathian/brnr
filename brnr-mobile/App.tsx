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
import * as Crypto from "expo-crypto";
import { useFonts } from "expo-font";
import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Pressable,
  SafeAreaView,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { createBurner } from "./src/api/auth";
import { registerDevice } from "./src/api/devices";
import { getHealth } from "./src/api/health";
import { Banner } from "./src/components/Banner";
import { configIssues } from "./src/config";
import { useCaptureProtection } from "./src/hooks/useCaptureProtection";
import { usePanicWipe } from "./src/hooks/usePanicWipe";
import { ChatScreen } from "./src/screens/ChatScreen";
import { StartChatScreen } from "./src/screens/StartChatScreen";
import {
  computeSinceISO,
  getDevicePlatform,
  SECURESTORE_KEYS,
  sessionStore,
} from "./src/state/session";
import { createChatSocket, type ChatSocketClient } from "./src/ws/chat";

type JsonRecord = Record<string, unknown>;

function isRecord(v: unknown): v is JsonRecord {
  return typeof v === "object" && v !== null;
}

function readString(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}

type Screen = "start" | "chat";

type BootstrapState = "idle" | "loading" | "ready" | "error";

type BannerState = Readonly<{
  kind: "info" | "warn" | "error";
  text: string;
}>;

async function getOrCreateDeviceId(): Promise<UUID> {
  try {
    const existing = await SecureStore.getItemAsync(SECURESTORE_KEYS.deviceId);
    if (existing) return existing;

    const id = Crypto.randomUUID();
    await SecureStore.setItemAsync(SECURESTORE_KEYS.deviceId, id);
    return id;
  } catch {
    return Crypto.randomUUID();
  }
}

async function tryGetNativePushToken(): Promise<string | null> {
  try {
    const perms = await Notifications.getPermissionsAsync();
    const finalPerm = perms.granted
      ? perms
      : await Notifications.requestPermissionsAsync();
    if (!finalPerm.granted) return null;

    if (Notifications.setNotificationChannelAsync) {
      await Notifications.setNotificationChannelAsync("default", {
        name: "default",
        importance: Notifications.AndroidImportance.DEFAULT,
      });
    }

    const token = await Notifications.getDevicePushTokenAsync();
    const tokenObj = isRecord(token) ? token : null;
    const data = tokenObj ? tokenObj.data : null;
    return readString(data);
  } catch {
    return null;
  }
}

function firstIssueMessage(issues: string[]): string {
  // Keep it short for banner space.
  if (issues.length === 1) return issues[0];
  return issues[0] ?? "App misconfigured.";
}

export default function App(): React.ReactElement {
  const [fontsLoaded] = useFonts({
    OpenSans_400Regular,
    OpenSans_600SemiBold,
    OpenSans_700Bold,
    OpenSans_800ExtraBold,
  });

  const [screen, setScreen] = useState<Screen>("start");
  const [banner, setBanner] = useState<BannerState | null>(null);
  const [bootstrapState, setBootstrapState] = useState<BootstrapState>("idle");

  // Track connect attempts so we can fail fast and avoid stranding users.
  const connectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingChatIdRef = useRef<UUID | null>(null);
  const intentionalDisconnectRef = useRef(false);

  const [snap, setSnap] = useState(() => sessionStore.getSnapshot());
  useEffect(
    () => sessionStore.subscribe(() => setSnap(sessionStore.getSnapshot())),
    [],
  );

  const socketRef = useRef<ChatSocketClient | null>(null);

  const runBootstrap = useCallback(
    (opts?: { clearBanner?: boolean }) => {
      if (opts?.clearBanner ?? true) {
        setBanner(null);
      }
      setBootstrapState("loading");

      void (async () => {
        try {
          const issues = configIssues();
          if (issues.length > 0) {
            setBootstrapState("error");
            setBanner({
              kind: "error",
              text: firstIssueMessage(issues),
            });
            return;
          }

          // Preflight reachability: gives a clean error when API isn't up.
          try {
            await getHealth({ timeoutMs: 3500 });
          } catch {
            setBootstrapState("error");
            setBanner({
              kind: "error",
              text: "Server unreachable.",
            });
            return;
          }

          const deviceId = await getOrCreateDeviceId();
          sessionStore.setDeviceId(deviceId);

          const burner = await createBurner();
          sessionStore.setTokens(burner.accessToken, burner.refreshToken);

          const nativeToken = await tryGetNativePushToken();

          // Epic 0: always register device identity, token optional.
          try {
            await registerDevice({
              deviceId,
              platform: getDevicePlatform(),
              ...(nativeToken ? { token: nativeToken } : {}),
            });
          } catch {
            setBootstrapState("error");
            setBanner({
              kind: "error",
              text: "Unable to register this device with the server.",
            });
            return;
          }

          setBootstrapState("ready");
        } catch {
          setBootstrapState("error");
          setBanner({ kind: "error", text: "Bootstrap failed." });
        }
      })();
    },
    [setBanner, setBootstrapState],
  );

  const retryBootstrap = useCallback(() => {
    runBootstrap();
  }, [runBootstrap]);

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

  useEffect(() => {
    let cancelled = false;

    async function bootstrap(): Promise<void> {
      setBootstrapState("loading");
      try {
        const issues = configIssues();
        if (issues.length > 0) {
          setBootstrapState("error");
          setBanner({ kind: "error", text: firstIssueMessage(issues) });
          return;
        }

        try {
          await getHealth({ timeoutMs: 3500 });
        } catch {
          if (cancelled) return;
          setBootstrapState("error");
          setBanner({ kind: "error", text: "Server unreachable." });
          return;
        }

        const deviceId = await getOrCreateDeviceId();
        if (cancelled) return;
        sessionStore.setDeviceId(deviceId);

        const burner = await createBurner();
        if (cancelled) return;
        sessionStore.setTokens(burner.accessToken, burner.refreshToken);

        const nativeToken = await tryGetNativePushToken();
        if (cancelled) return;

        // Epic 0: always register device identity, token optional.
        try {
          await registerDevice({
            deviceId,
            platform: getDevicePlatform(),
            ...(nativeToken ? { token: nativeToken } : {}),
          });
        } catch {
          if (cancelled) return;
          setBootstrapState("error");
          setBanner({
            kind: "error",
            text: "Unable to register this device with the server.",
          });
          return;
        }

        if (cancelled) return;
        setBootstrapState("ready");
      } catch {
        if (cancelled) return;
        setBootstrapState("error");
        setBanner({ kind: "error", text: "Bootstrap failed." });
      }
    }

    void bootstrap();
    return () => {
      cancelled = true;
    };
  }, []);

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

        // Only enter the chat screen once we have a successful hello.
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
  }, []);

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

    // Do NOT switch screens until server hello succeeds.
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
    <SafeAreaProvider>
      <SafeAreaView style={styles.root}>
        <StatusBar barStyle="light-content" />
        {banner ? (
          <Banner
            kind={banner.kind}
            text={banner.text}
            onDismiss={() => setBanner(null)}
          />
        ) : null}

        {!fontsLoaded ? (
          <View style={styles.splash}>
            <Text style={styles.splashTitle}>BRNR</Text>
            <Text style={styles.splashSub}>Loading…</Text>
          </View>
        ) : null}

        {fontsLoaded && bootstrapState === "error" ? (
          <View style={styles.retryRow}>
            <Text style={styles.retryText}>Our servers have gone cold</Text>
            <Pressable onPress={retryBootstrap} style={styles.retryBtn}>
              <Text style={styles.retryBtnText}>Retry</Text>
            </Pressable>
          </View>
        ) : null}

        {fontsLoaded ? (
          <View style={styles.body}>
            {screen === "chat" && snap.chatId && snap.deviceId ? (
              <ChatScreen
                chatId={snap.chatId}
                deviceId={snap.deviceId}
                connectionStatus={snap.connectionStatus}
                messages={snap.messages}
                onSend={(t, clientMessageId) => sendMessage(t, clientMessageId)}
                onDelete={(id) => deleteMessage(id)}
                onDisconnect={() => void disconnectChat()}
                onPanicWipe={panicWipe}
              />
            ) : (
              <StartChatScreen
                initialChatId={snap.chatId ?? undefined}
                onConnect={(chatId) => void connectChat(chatId)}
                actionsDisabled={bootstrapState === "loading"}
                statusText={
                  bootstrapState === "loading"
                    ? "Initializing…"
                    : bootstrapState === "error"
                      ? "Tap Retry above"
                      : undefined
                }
              />
            )}
          </View>
        ) : null}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#000000" },
  body: { flex: 1, backgroundColor: "#000000" },
  splash: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: "#000000",
    alignItems: "center",
    justifyContent: "center",
  },
  splashTitle: {
    color: "#00ff66",
    fontSize: 28,
    fontFamily: "OpenSans_800ExtraBold",
    letterSpacing: 2,
  },
  splashSub: {
    color: "#9cffc2",
    marginTop: 10,
    fontSize: 12,
    fontFamily: "OpenSans_600SemiBold",
    letterSpacing: 0.6,
    textTransform: "uppercase",
  },
  retryRow: {
    position: "absolute",
    top: 55,
    left: 0,
    right: 0,
    paddingHorizontal: 16,
    alignItems: "center",
  },
  retryText: {
    color: "#9cffc2",
    fontFamily: "OpenSans_600SemiBold",
    fontSize: 12,
    textTransform: "uppercase",
    letterSpacing: 0.6,
    marginBottom: 10,
  },
  retryBtn: {
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: "rgba(0,255,102,0.35)",
    backgroundColor: "rgba(0,0,0,0.6)",
  },
  retryBtnText: {
    color: "#00ff66",
    fontFamily: "OpenSans_700Bold",
    fontSize: 12,
    textTransform: "uppercase",
    letterSpacing: 0.8,
  },
});

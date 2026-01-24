import {
  MAX_MESSAGE_LEN,
  type CiphertextBundle,
  type MessageEnvelope,
  type UUID,
} from "@brnr/contracts";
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
import React, { useEffect, useMemo, useRef, useState } from "react";
import { SafeAreaView, StatusBar, StyleSheet, View } from "react-native";
import { createBurner } from "./src/api/auth";
import { registerDevice } from "./src/api/devices";
import { Banner } from "./src/components/Banner";
import { useCaptureProtection } from "./src/hooks/useCaptureProtection";
import { usePanicWipe } from "./src/hooks/usePanicWipe";
import { ChatScreen } from "./src/screens/ChatScreen";
import { StartChatScreen } from "./src/screens/StartChatScreen";
import {
  computeSinceISO,
  getDevicePlatform,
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

const SECURESTORE_KEYS = {
  deviceId: "brnr:deviceId",
} as const;

type Screen = "start" | "chat";

type BannerState = Readonly<{
  kind: "info" | "warn" | "error";
  text: string;
}>;

function dummyCiphertextBundle(): CiphertextBundle {
  // Opaque placeholder only; no E2EE in v1.
  return { v: 1, alg: "dummy", ct: "x" };
}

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

export default function App(): React.ReactElement {
  const [fontsLoaded] = useFonts({
    OpenSans_400Regular,
    OpenSans_600SemiBold,
    OpenSans_700Bold,
    OpenSans_800ExtraBold,
  });

  if (!fontsLoaded) {
    return null; // or splash/loading view if you prefer
  }

  const [screen, setScreen] = useState<Screen>("start");
  const [banner, setBanner] = useState<BannerState | null>(null);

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
    },
  });

  useCaptureProtection({
    enabled: true,
    onScreenshot: () => {
      setBanner({ kind: "warn", text: "Screenshot detected." });
    },
  });

  const isReady = Boolean(
    snap.deviceId && snap.accessToken && snap.refreshToken,
  );

  useEffect(() => {
    let cancelled = false;

    async function bootstrap(): Promise<void> {
      try {
        const deviceId = await getOrCreateDeviceId();
        if (cancelled) return;
        sessionStore.setDeviceId(deviceId);

        const burner = await createBurner();
        if (cancelled) return;
        sessionStore.setTokens(burner.accessToken, burner.refreshToken);

        const nativeToken = await tryGetNativePushToken();
        if (cancelled) return;

        if (nativeToken) {
          try {
            await registerDevice({
              deviceId,
              platform: getDevicePlatform(),
              token: nativeToken,
            });
          } catch {
            // Continue without push registration.
          }
        }
      } catch {
        setBanner({
          kind: "error",
          text: "Bootstrap failed. Check API base URL and try again.",
        });
      }
    }

    void bootstrap();
    return () => {
      cancelled = true;
    };
  }, []);

  const handlers = useMemo(() => {
    return {
      onServerHello: (payload: unknown) => {
        const payloadObj = isRecord(payload) ? payload : null;
        const syncUnknown = payloadObj ? payloadObj.sync : null;
        const syncObj = isRecord(syncUnknown) ? syncUnknown : null;

        const messagesUnknown = syncObj ? syncObj.messages : null;
        const tombstonesUnknown = syncObj ? syncObj.tombstones : null;

        const msgs = Array.isArray(messagesUnknown)
          ? (messagesUnknown as MessageEnvelope[])
          : [];
        const tombs = Array.isArray(tombstonesUnknown) ? tombstonesUnknown : [];

        sessionStore.setMessages(msgs);

        for (const t of tombs) {
          const tObj = isRecord(t) ? t : null;
          const mid = tObj ? tObj.messageId : null;
          const midStr = readString(mid);
          if (midStr) sessionStore.applyTombstone(midStr);
        }

        sessionStore.setConnectionStatus("connected");
        setBanner(null);
      },

      onMessageCreated: (env: MessageEnvelope) => {
        sessionStore.upsertMessage(env);
      },

      onMessageDeleted: (payload: unknown) => {
        const pObj = isRecord(payload) ? payload : null;
        const messageId = pObj ? pObj.messageId : null;
        const id = readString(messageId);
        if (id) sessionStore.applyTombstone(id);
      },

      onError: () => {
        setBanner({
          kind: "error",
          text: "Chat connection error. Disconnected.",
        });
        sessionStore.setConnectionStatus("error");
        try {
          socketRef.current?.disconnect();
        } catch {
          // ignore
        }
      },

      onConnect: () => {
        sessionStore.setConnectionStatus("connecting");
      },

      onDisconnect: () => {
        sessionStore.setConnectionStatus("disconnected");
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

    setScreen("chat");
  }

  async function disconnectChat(): Promise<void> {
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
      body: dummyCiphertextBundle(),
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
    <SafeAreaView style={styles.root}>
      <StatusBar barStyle="light-content" />
      {banner ? (
        <Banner
          kind={banner.kind}
          text={banner.text}
          onDismiss={() => setBanner(null)}
        />
      ) : null}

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
            disabled={!isReady}
          />
        )}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#000000" },
  body: { flex: 1, backgroundColor: "#000000" },
});

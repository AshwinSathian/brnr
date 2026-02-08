import type { ChatId, UUID } from "@brnr/contracts";
import React from "react";
import { Pressable, SafeAreaView, StatusBar, StyleSheet, Text, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { Banner } from "../components/Banner";
import { ChatScreen } from "../screens/ChatScreen";
import { StartChatScreen } from "../screens/StartChatScreen";
import type { BannerState, BootstrapState, Screen } from "./types";
import type { SessionState } from "../state/session";

type Props = Readonly<{
  banner: BannerState | null;
  bootstrapState: BootstrapState;
  fontsLoaded: boolean;
  screen: Screen;
  snap: SessionState;
  retryBootstrap: () => void;
  onBannerDismiss: () => void;
  onConnect: (chatId: ChatId) => void;
  onSend: (text: string, clientMessageId: UUID) => Promise<void>;
  onDelete: (messageId: UUID) => Promise<void>;
  onDisconnect: () => void;
  onPanicWipe: () => void;
}>;

export function AppView(props: Props): React.ReactElement {
  const startActionsDisabled = props.bootstrapState === "loading";
  const startStatusText = props.bootstrapState === "loading"
    ? "Initializing…"
    : props.bootstrapState === "error"
      ? "Tap Retry above"
      : undefined;

  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.root}>
        <StatusBar barStyle="light-content" />
        {props.banner ? (
          <Banner
            kind={props.banner.kind}
            text={props.banner.text}
            onDismiss={props.onBannerDismiss}
          />
        ) : null}

        {!props.fontsLoaded ? (
          <View style={styles.splash}>
            <Text style={styles.splashTitle}>BRNR</Text>
            <Text style={styles.splashSub}>Loading…</Text>
          </View>
        ) : null}

        {props.fontsLoaded && props.bootstrapState === "error" ? (
          <View style={styles.retryRow}>
            <Text style={styles.retryText}>Our servers have gone cold</Text>
            <Pressable onPress={props.retryBootstrap} style={styles.retryBtn}>
              <Text style={styles.retryBtnText}>Retry</Text>
            </Pressable>
          </View>
        ) : null}

        {props.fontsLoaded ? (
          <View style={styles.body}>
            {props.screen === "chat" && props.snap.chatId && props.snap.deviceId ? (
              <ChatScreen
                chatId={props.snap.chatId}
                deviceId={props.snap.deviceId}
                connectionStatus={props.snap.connectionStatus}
                messages={props.snap.messages}
                onSend={props.onSend}
                onDelete={props.onDelete}
                onDisconnect={props.onDisconnect}
                onPanicWipe={props.onPanicWipe}
              />
            ) : (
              <StartChatScreen
                initialChatId={props.snap.chatId ?? undefined}
                onConnect={props.onConnect}
                actionsDisabled={startActionsDisabled}
                statusText={startStatusText}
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

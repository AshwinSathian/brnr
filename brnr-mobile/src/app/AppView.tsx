import type { ChatId, ChatTtlOption, UUID } from "@brnr/contracts";
import React from "react";
import {
    StatusBar,
    StyleSheet,
    Text,
    View
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { Banner } from "../components/Banner";
import { BottomSheet } from "../components/BottomSheet";
import { ScreenTransition } from "../components/ScreenTransition";
import { ChatScreen } from "../screens/ChatScreen";
import { MatchmakingScreen } from "../screens/MatchmakingScreen";
import { OfflineScreen } from "../screens/OfflineScreen";
import { OnboardingScreen } from "../screens/OnboardingScreen";
import { SettingsScreen } from "../screens/SettingsScreen";
import { StartChatScreen } from "../screens/StartChatScreen";
import type { ThemeMode } from "../state/preferences";
import type { MatchmakingStatus, SessionState } from "../state/session";
import { Copy } from "../styles/microcopy";
import { rs } from "../styles/scale";
import { SR } from "../styles/spacing";
import { fonts, type MatrixColors } from "../styles/theme";
import { T } from "../styles/typography";
import { useAppTheme } from "../theme/AppThemeContext";
import type { BannerState, BootstrapState, Screen } from "./types";

type Props = Readonly<{
  banner: BannerState | null;
  bootstrapState: BootstrapState;
  fontsLoaded: boolean;
  screen: Screen;
  settingsOpen: boolean;
  onboardingInfoMode: boolean;
  snap: SessionState;
  retryBootstrap: () => void;
  onBannerDismiss: () => void;
  onConnect: (chatId: ChatId, ttl?: ChatTtlOption) => void;
  onSend: (text: string, clientMessageId: UUID, opts?: { burnAfterReading?: boolean }) => Promise<void>;
  onDelete: (messageId: UUID) => Promise<void>;
  onDisconnect: () => void;
  onPanicWipe: () => void;
  onRetryConnection: () => void;
  participantJoinedAt: number | null;
  isPeerTyping: boolean;
  peerSeenMessageId: string | null;
  onTypingStart: () => void;
  onTypingStop: () => void;
  onSendReadReceipt: (messageId: string) => void;
  onGetSafetyNumber: () => Promise<{ number: string; changed: boolean } | null>;
  onOpenOnboardingInfo: () => void;
  onCompleteOnboarding: () => void;
  onSkipOnboarding: () => void;
  onExitOnboardingInfo: () => void;
  onOpenSettings: () => void;
  onCloseSettings: () => void;
  onThemeModeChange: (mode: ThemeMode) => void;
  themeMode: ThemeMode;
  hapticsEnabled: boolean;
  soundsEnabled: boolean;
  randomChatAvailable: boolean;
  showReadReceipts: boolean;
  matchmakingStatus: MatchmakingStatus;
  matchmakingError: string | null;
  onHapticsEnabledChange: (enabled: boolean) => void;
  onSoundsEnabledChange: (enabled: boolean) => void;
  onRandomChatAvailableChange: (available: boolean) => void;
  onShowReadReceiptsChange: (enabled: boolean) => void;
  onRandomChat: () => void;
  onCancelMatchmaking: () => void;
  onRetryMatchmaking: () => void;
  onResetOnboarding: () => void;
}>;

export function AppView(props: Props): React.ReactElement {
  const { colors: C, resolved } = useAppTheme();
  const styles = React.useMemo(() => createStyles(C), [C]);

  const startActionsDisabled = props.bootstrapState === "loading";
  const startStatusText =
    props.bootstrapState === "loading"
      ? Copy.status.initializing
      : props.bootstrapState === "error"
        ? Copy.app.initializationFailedTapRetry
        : undefined;

  // Determine transition type per screen change.
  // onboarding → start: push (moving forward)
  // start → chat:       push (entering chat)
  // chat → start:       pop  (leaving chat)
  // start/chat → onboarding (info): fade (overlay feel)
  // back from onboarding info → start: fade
  const screenTransitionType = React.useMemo(() => {
    if (props.screen === "onboarding") return props.onboardingInfoMode ? "fade" : "none" as const;
    if (props.screen === "start") return "pop" as const;
    if (props.screen === "matchmaking") return "push" as const;
    if (props.screen === "chat") return "push" as const;
    return "none" as const;
  }, [props.onboardingInfoMode, props.screen]);

  return (
    <SafeAreaProvider>
      <View style={styles.root}>
        <StatusBar barStyle={resolved === "light" ? "dark-content" : "light-content"} />

        {/* Banner — only shown when not on the offline screen */}
        {props.banner && props.bootstrapState !== "error" ? (
          <SafeAreaView edges={["top"]}>
            <Banner
              kind={props.banner.kind}
              text={props.banner.text}
              onDismiss={props.onBannerDismiss}
            />
          </SafeAreaView>
        ) : null}

        {/* Splash — shown until fonts are loaded */}
        {!props.fontsLoaded ? (
          <View style={styles.splash}>
            <Text style={styles.splashTitle}>{Copy.app.brand}</Text>
            <Text style={styles.splashSub}>{Copy.app.loading}</Text>
          </View>
        ) : null}

        {/* Offline screen — full-screen takeover when bootstrap fails */}
        {props.fontsLoaded && props.bootstrapState === "error" ? (
          <OfflineScreen
            errorMessage={props.banner?.text}
            onRetry={props.retryBootstrap}
          />
        ) : null}

        {props.fontsLoaded && props.bootstrapState !== "error" ? (
          <SafeAreaView style={styles.body} edges={["bottom", "left", "right"]}>
            {/* Onboarding screen */}
            <ScreenTransition
              visible={props.screen === "onboarding"}
              type={screenTransitionType}
            >
              <OnboardingScreen
                infoMode={props.onboardingInfoMode}
                onContinue={
                  props.onboardingInfoMode
                    ? props.onExitOnboardingInfo
                    : props.onCompleteOnboarding
                }
                onSkip={props.onboardingInfoMode ? undefined : props.onSkipOnboarding}
                onBack={props.onboardingInfoMode ? props.onExitOnboardingInfo : undefined}
              />
            </ScreenTransition>

            {/* Start screen */}
            <ScreenTransition
              visible={props.screen === "start"}
              type={screenTransitionType}
            >
              <StartChatScreen
                initialChatId={props.snap.chatId ?? undefined}
                onConnect={props.onConnect}
                actionsDisabled={startActionsDisabled}
                statusText={startStatusText}
                onOpenOnboardingInfo={props.onOpenOnboardingInfo}
                onOpenSettings={props.onOpenSettings}
                randomChatAvailable={props.randomChatAvailable}
                onRandomChat={props.onRandomChat}
              />
            </ScreenTransition>

            {/* Matchmaking screen */}
            <ScreenTransition
              visible={props.screen === "matchmaking"}
              type={screenTransitionType}
            >
              <MatchmakingScreen
                matchmakingStatus={props.matchmakingStatus}
                matchmakingError={props.matchmakingError}
                onCancel={props.onCancelMatchmaking}
                onRetry={props.onRetryMatchmaking}
              />
            </ScreenTransition>

            {/* Chat screen */}
            <ScreenTransition
              visible={props.screen === "chat"}
              type={screenTransitionType}
            >
              {props.snap.chatId && props.snap.deviceId ? (
                <ChatScreen
                  chatId={props.snap.chatId}
                  deviceId={props.snap.deviceId}
                  connectionStatus={props.snap.connectionStatus}
                  messages={props.snap.messages}
                  decryptionFailedIds={props.snap.decryptionFailedIds}
                  burnedIds={props.snap.burnedIds}
                  onSend={props.onSend}
                  onDelete={props.onDelete}
                  onDisconnect={props.onDisconnect}
                  onPanicWipe={props.onPanicWipe}
                  onRetryConnection={props.onRetryConnection}
                  participantJoinedAt={props.participantJoinedAt}
                  isPeerTyping={props.isPeerTyping}
                  peerSeenMessageId={props.showReadReceipts ? props.peerSeenMessageId : null}
                  onTypingStart={props.onTypingStart}
                  onTypingStop={props.onTypingStop}
                  onSendReadReceipt={props.showReadReceipts ? props.onSendReadReceipt : undefined}
                  onGetSafetyNumber={props.onGetSafetyNumber}
                />
              ) : null}
            </ScreenTransition>

            {/* Settings — BottomSheet layered over current screen */}
            <BottomSheet
              visible={props.settingsOpen}
              onClose={props.onCloseSettings}
            >
              <SettingsScreen
                themeMode={props.themeMode}
                hapticsEnabled={props.hapticsEnabled}
                soundsEnabled={props.soundsEnabled}
                randomChatAvailable={props.randomChatAvailable}
                showReadReceipts={props.showReadReceipts}
                onThemeModeChange={props.onThemeModeChange}
                onHapticsEnabledChange={props.onHapticsEnabledChange}
                onSoundsEnabledChange={props.onSoundsEnabledChange}
                onRandomChatAvailableChange={props.onRandomChatAvailableChange}
                onShowReadReceiptsChange={props.onShowReadReceiptsChange}
                onResetOnboarding={props.onResetOnboarding}
              />
            </BottomSheet>
          </SafeAreaView>
        ) : null}
      </View>
    </SafeAreaProvider>
  );
}

function createStyles(C: MatrixColors): ReturnType<typeof StyleSheet.create> {
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: C.bg },
    body: { flex: 1, backgroundColor: C.bg },
    splash: {
      position: "absolute",
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      backgroundColor: C.bg,
      alignItems: "center",
      justifyContent: "center",
    },
    splashTitle: {
      fontFamily: fonts.extrabold,
      fontSize: rs(56),
      letterSpacing: 14,
      color: C.fg,
      // trim trailing letter-spacing
      marginRight: -14,
    },
    splashSub: {
      ...T.meta(C),
      color: C.muted,
      marginTop: SR.S3,
      letterSpacing: 0.3,
      fontSize: rs(12),
      fontFamily: fonts.medium,
    },
  });
}

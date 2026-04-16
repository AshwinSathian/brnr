import type { ChatId, UUID } from "@brnr/contracts";
import React from "react";
import {
    Pressable,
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
import { OnboardingScreen } from "../screens/OnboardingScreen";
import { SettingsScreen } from "../screens/SettingsScreen";
import { StartChatScreen } from "../screens/StartChatScreen";
import type { ThemeMode } from "../state/preferences";
import type { SessionState } from "../state/session";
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
  onConnect: (chatId: ChatId) => void;
  onSend: (text: string, clientMessageId: UUID) => Promise<void>;
  onDelete: (messageId: UUID) => Promise<void>;
  onDisconnect: () => void;
  onPanicWipe: () => void;
  onRetryConnection: () => void;
  participantJoinedAt: number | null;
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
  onHapticsEnabledChange: (enabled: boolean) => void;
  onSoundsEnabledChange: (enabled: boolean) => void;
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
    if (props.screen === "chat") return "push" as const;
    return "none" as const;
  }, [props.onboardingInfoMode, props.screen]);

  return (
    <SafeAreaProvider>
      <View style={styles.root}>
        <StatusBar barStyle={resolved === "light" ? "dark-content" : "light-content"} />

        {props.banner ? (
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

        {props.fontsLoaded && props.bootstrapState === "error" ? (
          <View style={styles.retryRow}>
            <Text style={styles.retryText}>
              {Copy.app.initializationDidNotComplete}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={Copy.app.retry}
              onPress={props.retryBootstrap}
              style={styles.retryBtn}
            >
              <Text style={styles.retryBtnText}>{Copy.app.retry}</Text>
            </Pressable>
          </View>
        ) : null}

        {props.fontsLoaded ? (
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
                  onSend={props.onSend}
                  onDelete={props.onDelete}
                  onDisconnect={props.onDisconnect}
                  onPanicWipe={props.onPanicWipe}
                  onRetryConnection={props.onRetryConnection}
                  participantJoinedAt={props.participantJoinedAt}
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
                onThemeModeChange={props.onThemeModeChange}
                onHapticsEnabledChange={props.onHapticsEnabledChange}
                onSoundsEnabledChange={props.onSoundsEnabledChange}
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
      letterSpacing: 1.4,
      textTransform: "uppercase",
      fontSize: rs(11),
      fontFamily: fonts.semibold,
    },
    retryRow: {
      marginHorizontal: SR.S4,
      marginTop: SR.S3,
      marginBottom: SR.S1,
      alignItems: "center",
    },
    retryText: {
      ...T.labelCaps(C),
      color: C.muted,
      textTransform: "uppercase",
      letterSpacing: 0.6,
      marginBottom: SR.S3,
    },
    retryBtn: {
      borderRadius: rs(12),
      paddingHorizontal: rs(14),
      paddingVertical: rs(10),
      borderWidth: 1,
      borderColor: C.border,
      backgroundColor: C.panel2,
    },
    retryBtnText: {
      ...T.labelCaps(C),
      color: C.fg,
      fontFamily: fonts.bold,
      textTransform: "uppercase",
      letterSpacing: 0.8,
    },
  });
}

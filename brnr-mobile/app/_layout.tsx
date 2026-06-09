import {
  PlusJakartaSans_400Regular,
  PlusJakartaSans_500Medium,
  PlusJakartaSans_600SemiBold,
  PlusJakartaSans_700Bold,
  PlusJakartaSans_800ExtraBold,
} from "@expo-google-fonts/plus-jakarta-sans";
import type { RandomMatchFoundPayload } from "@brnr/contracts";
import { Stack, usePathname, useRouter } from "expo-router";
import { useFonts } from "expo-font";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Linking, StatusBar, StyleSheet, Text, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { Banner } from "../src/components/Banner";
import { BottomSheet } from "../src/components/BottomSheet";
import { OfflineScreen } from "../src/screens/OfflineScreen";
import { SettingsScreen } from "../src/screens/SettingsScreen";
import {
  AppSessionProvider,
  type AppSessionContextValue,
} from "../src/context/AppSessionContext";
import { ensureNaclPrng } from "../src/crypto/e2ee/prng";
import { useAppBootstrap } from "../src/hooks/useAppBootstrap";
import { useCaptureProtection } from "../src/hooks/useCaptureProtection";
import { useChatSession } from "../src/hooks/useChatSession";
import { useMatchmaking } from "../src/hooks/useMatchmaking";
import {
  DEFAULT_HAPTICS_ENABLED,
  DEFAULT_RANDOM_CHAT_AVAILABLE,
  DEFAULT_SHOW_READ_RECEIPTS,
  DEFAULT_SOUNDS_ENABLED,
  DEFAULT_THEME_MODE,
  loadPreferences,
  setHapticsEnabled,
  setOnboardingCompleted,
  setShowReadReceipts,
  setSoundsEnabled,
  setThemeMode,
  type ThemeMode,
} from "../src/state/preferences";
import { AppThemeProvider } from "../src/theme/AppThemeContext";
import { useAppTheme } from "../src/theme/AppThemeContext";
import { fonts, type MatrixColors } from "../src/styles/theme";
import { T } from "../src/styles/typography";
import { SR } from "../src/styles/spacing";
import { rs } from "../src/styles/scale";
import { Copy } from "../src/styles/microcopy";
import { setFeedbackPrefs } from "../src/utils/feedback";
import { setSoundPrefs, sound } from "../src/utils/sound";

ensureNaclPrng();

export default function RootLayout(): React.ReactElement {
  const [fontsLoaded] = useFonts({
    PlusJakartaSans_400Regular,
    PlusJakartaSans_500Medium,
    PlusJakartaSans_600SemiBold,
    PlusJakartaSans_700Bold,
    PlusJakartaSans_800ExtraBold,
  });

  const router = useRouter();
  const pathname = usePathname();
  const { bootstrapState, banner, runBootstrap, setBanner } = useAppBootstrap();

  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [themeMode, setThemeModeState] = useState<ThemeMode>(DEFAULT_THEME_MODE);
  const [onboardingCompleted, setOnboardingCompletedState] = useState(false);
  const [hapticsEnabled, setHapticsEnabledState] = useState(DEFAULT_HAPTICS_ENABLED);
  const [soundsEnabled, setSoundsEnabledState] = useState(DEFAULT_SOUNDS_ENABLED);
  const [randomChatAvailable, setRandomChatAvailableState] = useState(DEFAULT_RANDOM_CHAT_AVAILABLE);
  const [showReadReceipts, setShowReadReceiptsState] = useState(DEFAULT_SHOW_READ_RECEIPTS);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [onboardingInfoMode, setOnboardingInfoMode] = useState(false);

  const navigate = useCallback(
    (to: 'start' | 'chat' | 'onboarding' | 'matchmaking', chatId?: string) => {
      switch (to) {
        case 'start': router.replace('/start'); break;
        case 'chat': router.replace(`/chat/${chatId ?? ''}`); break;
        case 'onboarding': router.replace('/onboarding'); break;
        case 'matchmaking': router.replace('/matchmaking'); break;
      }
    },
    [router],
  );

  const {
    snap,
    connectChat,
    sendMessage,
    deleteMessage,
    disconnectChat,
    retryConnection,
    panicWipe,
    participantJoinedAt,
    isPeerTyping,
    peerSeenMessageId,
    sendReadReceipt,
    typingStart,
    typingStop,
    getSafetyNumber,
  } = useChatSession({ navigate, setBanner, runBootstrap });

  const connectChatFromMatch = useCallback(
    async (payload: RandomMatchFoundPayload): Promise<void> => {
      await connectChat(payload.chatId, { preserveScreen: true });
    },
    [connectChat],
  );

  const {
    matchmakingStatus,
    matchmakingError,
    joinRandomQueue,
    leaveRandomQueue,
    toggleAvailability,
  } = useMatchmaking({ navigate, connectChatFromMatch });

  useEffect(() => {
    let mounted = true;
    void (async () => {
      const prefs = await loadPreferences();
      if (!mounted) return;
      setThemeModeState(prefs.themeMode);
      setOnboardingCompletedState(prefs.onboardingCompleted);
      setHapticsEnabledState(prefs.hapticsEnabled);
      setSoundsEnabledState(prefs.soundsEnabled);
      setRandomChatAvailableState(prefs.randomChatAvailable);
      setShowReadReceiptsState(prefs.showReadReceipts);
      setFeedbackPrefs({ hapticsEnabled: prefs.hapticsEnabled });
      setSoundPrefs({ soundsEnabled: prefs.soundsEnabled });
      setOnboardingInfoMode(false);
      setSettingsLoaded(true);
    })();
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    setSoundPrefs({ soundsEnabled });
    if (soundsEnabled) sound.preload();
  }, [soundsEnabled]);

  const prevConnectionStatusRef = useRef(snap.connectionStatus);
  useEffect(() => {
    const prev = prevConnectionStatusRef.current;
    if (snap.connectionStatus === "connected" && prev !== "connected") {
      sound.playJoinChime();
    }
    prevConnectionStatusRef.current = snap.connectionStatus;
  }, [snap.connectionStatus]);

  const handleDeepLink = useCallback(
    (url: string | null): void => {
      if (!url) return;
      const chatMatch =
        /^brnr:\/\/chat\/([A-Za-z0-9]{12})$/.exec(url) ??
        /\/c\/([A-Za-z0-9]{12})$/.exec(url);
      const chatId = chatMatch?.[1];
      if (chatId) {
        router.replace('/start');
        void connectChat(chatId);
      }
    },
    [connectChat, router],
  );

  useEffect(() => {
    void Linking.getInitialURL().then(handleDeepLink);
    const sub = Linking.addEventListener("url", ({ url }) => handleDeepLink(url));
    return () => sub.remove();
  }, [handleDeepLink]);

  useCaptureProtection({
    enabled: settingsLoaded && pathname.startsWith('/chat/') && onboardingCompleted,
    onScreenshot: () => setBanner({ kind: "warn", text: "Screenshot detected." }),
  });

  async function handleThemeModeChange(mode: ThemeMode): Promise<void> {
    setThemeModeState(mode);
    try { await setThemeMode(mode); } catch { /* ignore */ }
  }

  async function handleHapticsEnabledChange(enabled: boolean): Promise<void> {
    setHapticsEnabledState(enabled);
    setFeedbackPrefs({ hapticsEnabled: enabled });
    try { await setHapticsEnabled(enabled); } catch { /* ignore */ }
  }

  async function handleSoundsEnabledChange(enabled: boolean): Promise<void> {
    setSoundsEnabledState(enabled);
    setSoundPrefs({ soundsEnabled: enabled });
    try { await setSoundsEnabled(enabled); } catch { /* ignore */ }
  }

  async function handleRandomChatAvailableChange(available: boolean): Promise<void> {
    setRandomChatAvailableState(available);
    try { await toggleAvailability(available); } catch { /* ignore */ }
  }

  async function handleShowReadReceiptsChange(enabled: boolean): Promise<void> {
    setShowReadReceiptsState(enabled);
    try { await setShowReadReceipts(enabled); } catch { /* ignore */ }
  }

  async function handleCompleteOnboarding(): Promise<void> {
    setOnboardingCompletedState(true);
    setOnboardingInfoMode(false);
    router.replace('/start');
    try { await setOnboardingCompleted(true); } catch { /* ignore */ }
  }

  async function handleResetOnboarding(): Promise<void> {
    setSettingsOpen(false);
    setOnboardingCompletedState(false);
    setOnboardingInfoMode(false);
    router.replace('/onboarding');
    try { await setOnboardingCompleted(false); } catch { /* ignore */ }
  }

  function handleOpenOnboardingInfo(): void {
    setOnboardingInfoMode(true);
    router.replace('/onboarding');
  }

  function handleExitOnboardingInfo(): void {
    setOnboardingInfoMode(false);
    router.replace('/start');
  }

  const sessionValue: AppSessionContextValue = {
    settingsLoaded,
    bootstrapState,
    banner,
    setBanner,
    runBootstrap,
    snap,
    connectChat,
    sendMessage,
    deleteMessage,
    disconnectChat,
    retryConnection,
    panicWipe,
    participantJoinedAt,
    isPeerTyping,
    peerSeenMessageId,
    sendReadReceipt,
    typingStart,
    typingStop,
    getSafetyNumber,
    onboardingCompleted,
    themeMode,
    hapticsEnabled,
    soundsEnabled,
    randomChatAvailable,
    showReadReceipts,
    settingsOpen,
    openSettings: () => setSettingsOpen(true),
    closeSettings: () => setSettingsOpen(false),
    onboardingInfoMode,
    handleThemeModeChange,
    handleHapticsEnabledChange,
    handleSoundsEnabledChange,
    handleRandomChatAvailableChange,
    handleShowReadReceiptsChange,
    handleCompleteOnboarding,
    handleResetOnboarding,
    handleOpenOnboardingInfo,
    handleExitOnboardingInfo,
    matchmakingStatus,
    matchmakingError,
    joinRandomQueue,
    leaveRandomQueue,
    toggleAvailability,
  };

  return (
    <AppThemeProvider
      mode={themeMode}
      setMode={(mode) => { void handleThemeModeChange(mode); }}
    >
      <AppSessionProvider value={sessionValue}>
        <LayoutShell
          fontsLoaded={fontsLoaded ?? false}
          bootstrapState={bootstrapState}
          banner={banner}
          settingsOpen={settingsOpen}
          showReadReceipts={showReadReceipts}
          themeMode={themeMode}
          hapticsEnabled={hapticsEnabled}
          soundsEnabled={soundsEnabled}
          randomChatAvailable={randomChatAvailable}
          onBannerDismiss={() => setBanner(null)}
          onRetryBootstrap={runBootstrap}
          onCloseSettings={() => setSettingsOpen(false)}
          onThemeModeChange={(mode) => { void handleThemeModeChange(mode); }}
          onHapticsEnabledChange={(enabled) => { void handleHapticsEnabledChange(enabled); }}
          onSoundsEnabledChange={(enabled) => { void handleSoundsEnabledChange(enabled); }}
          onRandomChatAvailableChange={(available) => { void handleRandomChatAvailableChange(available); }}
          onShowReadReceiptsChange={(enabled) => { void handleShowReadReceiptsChange(enabled); }}
          onResetOnboarding={() => { void handleResetOnboarding(); }}
        />
      </AppSessionProvider>
    </AppThemeProvider>
  );
}

type LayoutShellProps = Readonly<{
  fontsLoaded: boolean;
  bootstrapState: import("../src/app/types").BootstrapState;
  banner: import("../src/app/types").BannerState | null;
  settingsOpen: boolean;
  showReadReceipts: boolean;
  themeMode: ThemeMode;
  hapticsEnabled: boolean;
  soundsEnabled: boolean;
  randomChatAvailable: boolean;
  onBannerDismiss: () => void;
  onRetryBootstrap: () => void;
  onCloseSettings: () => void;
  onThemeModeChange: (mode: ThemeMode) => void;
  onHapticsEnabledChange: (enabled: boolean) => void;
  onSoundsEnabledChange: (enabled: boolean) => void;
  onRandomChatAvailableChange: (available: boolean) => void;
  onShowReadReceiptsChange: (enabled: boolean) => void;
  onResetOnboarding: () => void;
}>;

function LayoutShell(props: LayoutShellProps): React.ReactElement {
  const { colors: C, resolved } = useAppTheme();
  const styles = React.useMemo(() => createStyles(C), [C]);

  return (
    <SafeAreaProvider>
      <View style={styles.root}>
        <StatusBar barStyle={resolved === "light" ? "dark-content" : "light-content"} />

        {props.banner && props.bootstrapState !== "error" ? (
          <SafeAreaView edges={["top"]}>
            <Banner
              kind={props.banner.kind}
              text={props.banner.text}
              onDismiss={props.onBannerDismiss}
            />
          </SafeAreaView>
        ) : null}

        {!props.fontsLoaded ? (
          <View style={styles.splash}>
            <Text style={styles.splashTitle}>{Copy.app.brand}</Text>
            <Text style={styles.splashSub}>{Copy.app.loading}</Text>
          </View>
        ) : null}

        {props.fontsLoaded && props.bootstrapState === "error" ? (
          <OfflineScreen
            errorMessage={props.banner?.text}
            onRetry={props.onRetryBootstrap}
          />
        ) : null}

        {props.fontsLoaded && props.bootstrapState !== "error" ? (
          <Stack screenOptions={{ headerShown: false, animation: "fade" }} />
        ) : null}

        <BottomSheet visible={props.settingsOpen} onClose={props.onCloseSettings}>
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
      </View>
    </SafeAreaProvider>
  );
}

function createStyles(C: MatrixColors): ReturnType<typeof StyleSheet.create> {
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: C.bg },
    splash: {
      position: "absolute",
      top: 0, left: 0, right: 0, bottom: 0,
      backgroundColor: C.bg,
      alignItems: "center",
      justifyContent: "center",
    },
    splashTitle: {
      fontFamily: fonts.extrabold,
      fontSize: rs(56),
      letterSpacing: 14,
      color: C.fg,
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

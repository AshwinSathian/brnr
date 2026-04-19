import {
    PlusJakartaSans_400Regular,
    PlusJakartaSans_500Medium,
    PlusJakartaSans_600SemiBold,
    PlusJakartaSans_700Bold,
    PlusJakartaSans_800ExtraBold,
} from "@expo-google-fonts/plus-jakarta-sans";
import { useFonts } from "expo-font";
import React, { useEffect, useRef, useState } from "react";
import { AppView } from "./src/app/AppView";
import type { Screen } from "./src/app/types";
import { ensureNaclPrng } from "./src/crypto/e2ee/prng";
import { useAppBootstrap } from "./src/hooks/useAppBootstrap";
import { useCaptureProtection } from "./src/hooks/useCaptureProtection";
import { useChatSession } from "./src/hooks/useChatSession";
import {
    DEFAULT_HAPTICS_ENABLED,
    DEFAULT_SOUNDS_ENABLED,
    DEFAULT_THEME_MODE,
    loadPreferences,
    setHapticsEnabled,
    setOnboardingCompleted,
    setSoundsEnabled,
    setThemeMode,
    type ThemeMode
} from "./src/state/preferences";
import { AppThemeProvider } from "./src/theme/AppThemeContext";
import { setFeedbackPrefs } from "./src/utils/feedback";
import { setSoundPrefs, sound } from "./src/utils/sound";

ensureNaclPrng();

export default function App(): React.ReactElement {
  const [fontsLoaded] = useFonts({
    PlusJakartaSans_400Regular,
    PlusJakartaSans_500Medium,
    PlusJakartaSans_600SemiBold,
    PlusJakartaSans_700Bold,
    PlusJakartaSans_800ExtraBold,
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
  const [settingsOpen, setSettingsOpen] = useState(false);

  const {
    snap,
    connectChat,
    sendMessage,
    deleteMessage,
    disconnectChat,
    retryConnection,
    panicWipe,
    participantJoinedAt,
  } = useChatSession({
    setScreen,
    setBanner,
    runBootstrap,
  });

  const prevConnectionStatusRef = useRef(snap.connectionStatus);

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

  function openSettings(): void {
    setSettingsOpen(true);
  }

  function closeSettings(): void {
    setSettingsOpen(false);
  }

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

  useCaptureProtection({
    enabled: settingsLoaded && screen === "chat" && onboardingCompleted,
    onScreenshot: () => {
      setBanner({ kind: "warn", text: "Screenshot detected." });
    },
  });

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
        settingsOpen={settingsOpen}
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
        participantJoinedAt={participantJoinedAt}
        onOpenOnboardingInfo={handleOpenOnboardingInfo}
        onCompleteOnboarding={() => void handleCompleteOnboarding()}
        onSkipOnboarding={() => void handleCompleteOnboarding()}
        onExitOnboardingInfo={handleExitOnboardingInfo}
        onOpenSettings={openSettings}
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

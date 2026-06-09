import {
    PlusJakartaSans_400Regular,
    PlusJakartaSans_500Medium,
    PlusJakartaSans_600SemiBold,
    PlusJakartaSans_700Bold,
    PlusJakartaSans_800ExtraBold,
} from "@expo-google-fonts/plus-jakarta-sans";
import type { ChatTtlOption, RandomMatchFoundPayload } from "@brnr/contracts";
import { useFonts } from "expo-font";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Linking } from "react-native";
import { AppView } from "./src/app/AppView";
import type { Screen } from "./src/app/types";
import { ensureNaclPrng } from "./src/crypto/e2ee/prng";
import { useAppBootstrap } from "./src/hooks/useAppBootstrap";
import { useCaptureProtection } from "./src/hooks/useCaptureProtection";
import { useChatSession } from "./src/hooks/useChatSession";
import { useMatchmaking } from "./src/hooks/useMatchmaking";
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
  const [hapticsEnabled, setHapticsEnabledState] = useState(DEFAULT_HAPTICS_ENABLED);
  const [soundsEnabled, setSoundsEnabledState] = useState(DEFAULT_SOUNDS_ENABLED);
  const [randomChatAvailable, setRandomChatAvailableState] = useState(DEFAULT_RANDOM_CHAT_AVAILABLE);
  const [showReadReceipts, setShowReadReceiptsState] = useState(DEFAULT_SHOW_READ_RECEIPTS);

  const [screen, setScreen] = useState<Screen>("onboarding");
  const [onboardingInfoMode, setOnboardingInfoMode] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const navigate = (to: 'start' | 'chat', chatId?: string): void => {
    if (to === 'chat') { void chatId; setScreen('chat'); }
    else setScreen(to);
  };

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
  } = useChatSession({
    navigate,
    setBanner,
    runBootstrap,
  });

  const connectChatFromMatch = useCallback(
    async (payload: RandomMatchFoundPayload): Promise<void> => {
      await connectChat(payload.chatId, { preserveScreen: true });
    },
    [connectChat],
  );

  const handleDeepLink = useCallback(
    (url: string | null): void => {
      if (!url) return;
      // Handles brnr://chat/:chatId and https://brnr-api.../c/:chatId
      const chatMatch =
        /^brnr:\/\/chat\/([A-Za-z0-9]{12})$/.exec(url) ??
        /\/c\/([A-Za-z0-9]{12})$/.exec(url);
      const chatId = chatMatch?.[1];
      if (chatId) {
        setScreen("start");
        void connectChat(chatId);
      }
    },
    [connectChat],
  );

  // Handle deep links that launch the app (cold start)
  useEffect(() => {
    void Linking.getInitialURL().then(handleDeepLink);
    const sub = Linking.addEventListener("url", ({ url }) => handleDeepLink(url));
    return () => sub.remove();
  }, [handleDeepLink]);

  const {
    matchmakingStatus,
    matchmakingError,
    joinRandomQueue,
    leaveRandomQueue,
    toggleAvailability,
  } = useMatchmaking({ navigate: (to) => setScreen(to as Screen), connectChatFromMatch });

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
      setRandomChatAvailableState(prefs.randomChatAvailable);
      setShowReadReceiptsState(prefs.showReadReceipts);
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
    setSettingsOpen(false);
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

  async function handleRandomChatAvailableChange(available: boolean): Promise<void> {
    setRandomChatAvailableState(available);
    try {
      await toggleAvailability(available);
    } catch {
      // ignore
    }
  }

  async function handleShowReadReceiptsChange(enabled: boolean): Promise<void> {
    setShowReadReceiptsState(enabled);
    try {
      await setShowReadReceipts(enabled);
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
        onConnect={(chatId: string, ttl?: ChatTtlOption) => void connectChat(chatId, { ttl })}
        onSend={(text, clientMessageId, opts) => sendMessage(text, clientMessageId, opts)}
        onDelete={(id) => deleteMessage(id)}
        onDisconnect={() => void disconnectChat()}
        onPanicWipe={panicWipe}
        onRetryConnection={retryConnection}
        participantJoinedAt={participantJoinedAt}
        isPeerTyping={isPeerTyping}
        peerSeenMessageId={peerSeenMessageId}
        showReadReceipts={showReadReceipts}
        onSendReadReceipt={sendReadReceipt}
        onTypingStart={() => {
          const s = snap;
          if (s.chatId && s.chatParticipantId) {
            typingStart({ chatId: s.chatId, participantId: s.chatParticipantId });
          }
        }}
        onTypingStop={() => {
          const s = snap;
          if (s.chatId && s.chatParticipantId) {
            typingStop({ chatId: s.chatId, participantId: s.chatParticipantId });
          }
        }}
        onGetSafetyNumber={getSafetyNumber}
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
        randomChatAvailable={randomChatAvailable}
        onShowReadReceiptsChange={(enabled) => void handleShowReadReceiptsChange(enabled)}
        matchmakingStatus={matchmakingStatus}
        matchmakingError={matchmakingError}
        onHapticsEnabledChange={(enabled) => void handleHapticsEnabledChange(enabled)}
        onSoundsEnabledChange={(enabled) => void handleSoundsEnabledChange(enabled)}
        onRandomChatAvailableChange={(available) => void handleRandomChatAvailableChange(available)}
        onRandomChat={() => void joinRandomQueue()}
        onCancelMatchmaking={leaveRandomQueue}
        onRetryMatchmaking={() => void joinRandomQueue()}
        onResetOnboarding={() => void handleResetOnboarding()}
      />
    </AppThemeProvider>
  );
}

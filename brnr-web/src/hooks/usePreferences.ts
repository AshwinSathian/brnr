import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import {
  type Preferences,
  type ThemeMode,
  preferencesStore,
} from "../state/preferences";

export function usePreferences(): {
  prefs: Preferences;
  setTheme: (mode: ThemeMode) => void;
  setSoundEnabled: (v: boolean) => void;
  setShowReadReceipts: (v: boolean) => void;
  setRandomChatAvailable: (v: boolean) => void;
  setOnboardingCompleted: (v: boolean) => void;
} {
  const prefs = useSyncExternalStore(
    preferencesStore.subscribe,
    preferencesStore.get,
    preferencesStore.get,
  );

  const setTheme = useCallback((mode: ThemeMode) => {
    preferencesStore.set("themeMode", mode);
  }, []);

  const setSoundEnabled = useCallback((v: boolean) => {
    preferencesStore.set("soundEnabled", v);
  }, []);

  const setShowReadReceipts = useCallback((v: boolean) => {
    preferencesStore.set("showReadReceipts", v);
  }, []);

  const setRandomChatAvailable = useCallback((v: boolean) => {
    preferencesStore.set("randomChatAvailable", v);
  }, []);

  const setOnboardingCompleted = useCallback((v: boolean) => {
    preferencesStore.set("onboardingCompleted", v);
  }, []);

  return {
    prefs,
    setTheme,
    setSoundEnabled,
    setShowReadReceipts,
    setRandomChatAvailable,
    setOnboardingCompleted,
  };
}

export function useResolvedTheme(): "dark" | "light" {
  const { prefs } = usePreferences();

  const [systemDark, setSystemDark] = useState(
    () => window.matchMedia("(prefers-color-scheme: dark)").matches,
  );

  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const handler = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);

  if (prefs.themeMode === "system") return systemDark ? "dark" : "light";
  return prefs.themeMode;
}

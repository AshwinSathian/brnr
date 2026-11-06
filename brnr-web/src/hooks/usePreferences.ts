import { useCallback, useSyncExternalStore } from "react";
import {
  type Preferences,
  type ThemeMode,
  preferencesStore,
} from "../state/preferences";

export function usePreferences(): {
  prefs: Preferences;
  setTheme: (mode: ThemeMode) => void;
  setShowReadReceipts: (v: boolean) => void;
  setDiscreet: (v: boolean) => void;
} {
  const prefs = useSyncExternalStore(
    preferencesStore.subscribe,
    preferencesStore.get,
    preferencesStore.get,
  );

  const setTheme = useCallback((mode: ThemeMode) => {
    preferencesStore.set("themeMode", mode);
  }, []);

  const setShowReadReceipts = useCallback((v: boolean) => {
    preferencesStore.set("showReadReceipts", v);
  }, []);

  const setDiscreet = useCallback((v: boolean) => {
    preferencesStore.set("discreet", v);
  }, []);

  return {
    prefs,
    setTheme,
    setShowReadReceipts,
    setDiscreet,
  };
}

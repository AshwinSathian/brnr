import * as SecureStore from "expo-secure-store";
import AsyncStorage from "@react-native-async-storage/async-storage";

export const ONBOARDING_COMPLETED_KEY = "brnr:onboardingCompleted";
export const ONBOARDING_COMPLETED_FALLBACK_KEY =
  "brnr:onboardingCompleted:fallback";
export const SETTINGS_THEME_MODE_KEY = "brnr:settingsThemeMode";

export const THEME_MODE_SYSTEM = "system";
export const THEME_MODE_LIGHT = "light";
export const THEME_MODE_DARK = "dark";

export type ThemeMode =
  | typeof THEME_MODE_SYSTEM
  | typeof THEME_MODE_LIGHT
  | typeof THEME_MODE_DARK;

export type AppPreferences = Readonly<{
  onboardingCompleted: boolean;
  themeMode: ThemeMode;
}>;

export const DEFAULT_THEME_MODE: ThemeMode = THEME_MODE_DARK;

function parseBoolean(raw: string | null, fallback: boolean): boolean {
  if (raw === "true") return true;
  if (raw === "false") return false;
  return fallback;
}

function parseThemeMode(raw: string | null): ThemeMode {
  if (raw === THEME_MODE_SYSTEM) return THEME_MODE_SYSTEM;
  if (raw === THEME_MODE_LIGHT) return THEME_MODE_LIGHT;
  if (raw === THEME_MODE_DARK) return THEME_MODE_DARK;
  return DEFAULT_THEME_MODE;
}

export async function loadPreferences(): Promise<AppPreferences> {
  let onboardingRaw: string | null = null;
  let themeModeRaw: string | null = null;

  try {
    [onboardingRaw, themeModeRaw] = await Promise.all([
      SecureStore.getItemAsync(ONBOARDING_COMPLETED_KEY),
      SecureStore.getItemAsync(SETTINGS_THEME_MODE_KEY),
    ]);
  } catch {
    onboardingRaw = null;
    themeModeRaw = null;
  }

  if (onboardingRaw !== "true" && onboardingRaw !== "false") {
    try {
      onboardingRaw = await AsyncStorage.getItem(
        ONBOARDING_COMPLETED_FALLBACK_KEY,
      );
    } catch {
      onboardingRaw = null;
    }
  }

  return {
    onboardingCompleted: parseBoolean(onboardingRaw, false),
    themeMode: parseThemeMode(themeModeRaw),
  };
}

export async function setOnboardingCompleted(completed: boolean): Promise<void> {
  const value = completed ? "true" : "false";
  await Promise.allSettled([
    SecureStore.setItemAsync(ONBOARDING_COMPLETED_KEY, value),
    AsyncStorage.setItem(ONBOARDING_COMPLETED_FALLBACK_KEY, value),
  ]);
}

export async function setThemeMode(mode: ThemeMode): Promise<void> {
  await SecureStore.setItemAsync(SETTINGS_THEME_MODE_KEY, mode);
}

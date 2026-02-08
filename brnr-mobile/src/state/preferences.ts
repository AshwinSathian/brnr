import * as SecureStore from "expo-secure-store";

export const ONBOARDING_COMPLETED_KEY = "brnr:onboardingCompleted";
export const SETTINGS_THEME_MODE_KEY = "brnr:settingsThemeMode";
export const SETTINGS_CAPTURE_PROTECTION_KEY =
  "brnr:settingsCaptureProtectionEnabled";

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
  captureProtectionEnabled: boolean;
}>;

export const DEFAULT_THEME_MODE: ThemeMode = THEME_MODE_DARK;
export const DEFAULT_CAPTURE_PROTECTION_ENABLED = true;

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
  try {
    const [onboardingRaw, themeModeRaw, captureRaw] = await Promise.all([
      SecureStore.getItemAsync(ONBOARDING_COMPLETED_KEY),
      SecureStore.getItemAsync(SETTINGS_THEME_MODE_KEY),
      SecureStore.getItemAsync(SETTINGS_CAPTURE_PROTECTION_KEY),
    ]);

    return {
      onboardingCompleted: parseBoolean(onboardingRaw, false),
      themeMode: parseThemeMode(themeModeRaw),
      captureProtectionEnabled: parseBoolean(
        captureRaw,
        DEFAULT_CAPTURE_PROTECTION_ENABLED,
      ),
    };
  } catch {
    return {
      onboardingCompleted: false,
      themeMode: DEFAULT_THEME_MODE,
      captureProtectionEnabled: DEFAULT_CAPTURE_PROTECTION_ENABLED,
    };
  }
}

export async function setOnboardingCompleted(completed: boolean): Promise<void> {
  await SecureStore.setItemAsync(
    ONBOARDING_COMPLETED_KEY,
    completed ? "true" : "false",
  );
}

export async function setThemeMode(mode: ThemeMode): Promise<void> {
  await SecureStore.setItemAsync(SETTINGS_THEME_MODE_KEY, mode);
}

export async function setCaptureProtectionEnabled(
  enabled: boolean,
): Promise<void> {
  await SecureStore.setItemAsync(
    SETTINGS_CAPTURE_PROTECTION_KEY,
    enabled ? "true" : "false",
  );
}

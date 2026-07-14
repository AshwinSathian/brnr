import * as SecureStore from "expo-secure-store";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Crypto from "expo-crypto";

export const ONBOARDING_COMPLETED_KEY = "brnr:onboardingCompleted";
export const ONBOARDING_COMPLETED_FALLBACK_KEY =
  "brnr:onboardingCompleted:fallback";
export const SETTINGS_THEME_MODE_KEY = "brnr:settingsThemeMode";
export const SETTINGS_HAPTICS_ENABLED_KEY = "brnr:settingsHapticsEnabled";
export const SETTINGS_SOUNDS_ENABLED_KEY = "brnr:settingsSoundsEnabled";
export const SETTINGS_SHOW_READ_RECEIPTS_KEY = "brnr:settingsShowReadReceipts";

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
  hapticsEnabled: boolean;
  soundsEnabled: boolean;
  /** Whether to send and display read receipts. Defaults to true. */
  showReadReceipts: boolean;
}>;

export const DEFAULT_THEME_MODE: ThemeMode = THEME_MODE_DARK;
export const DEFAULT_HAPTICS_ENABLED = true;
export const DEFAULT_SOUNDS_ENABLED = false;
export const DEFAULT_SHOW_READ_RECEIPTS = true;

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
  let hapticsEnabledRaw: string | null = null;
  let soundsEnabledRaw: string | null = null;
  let showReadReceiptsRaw: string | null = null;

  try {
    [
      onboardingRaw,
      themeModeRaw,
      hapticsEnabledRaw,
      soundsEnabledRaw,
      showReadReceiptsRaw,
    ] = await Promise.all([
      SecureStore.getItemAsync(ONBOARDING_COMPLETED_KEY),
      SecureStore.getItemAsync(SETTINGS_THEME_MODE_KEY),
      SecureStore.getItemAsync(SETTINGS_HAPTICS_ENABLED_KEY),
      SecureStore.getItemAsync(SETTINGS_SOUNDS_ENABLED_KEY),
      SecureStore.getItemAsync(SETTINGS_SHOW_READ_RECEIPTS_KEY),
    ]);
  } catch {
    onboardingRaw = null;
    themeModeRaw = null;
    hapticsEnabledRaw = null;
    soundsEnabledRaw = null;
    showReadReceiptsRaw = null;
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
    hapticsEnabled: parseBoolean(hapticsEnabledRaw, DEFAULT_HAPTICS_ENABLED),
    soundsEnabled: parseBoolean(soundsEnabledRaw, DEFAULT_SOUNDS_ENABLED),
    showReadReceipts: parseBoolean(showReadReceiptsRaw, DEFAULT_SHOW_READ_RECEIPTS),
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

export async function setHapticsEnabled(enabled: boolean): Promise<void> {
  const value = enabled ? "true" : "false";
  await SecureStore.setItemAsync(SETTINGS_HAPTICS_ENABLED_KEY, value);
}

export async function setSoundsEnabled(enabled: boolean): Promise<void> {
  const value = enabled ? "true" : "false";
  await SecureStore.setItemAsync(SETTINGS_SOUNDS_ENABLED_KEY, value);
}

export async function setShowReadReceipts(enabled: boolean): Promise<void> {
  const value = enabled ? "true" : "false";
  await SecureStore.setItemAsync(SETTINGS_SHOW_READ_RECEIPTS_KEY, value);
}

// ─── Local chat block-list ───────────────────────────────────────────────
// Client-side only, never synced to the server. Stores sha256(chatId) hex
// hashes rather than raw chat codes, mirroring how the server never learns
// which chats a device has blocked — see docs/relaunch/02-trust-safety-compliance.md §3.2.

export const BLOCKED_CHATS_KEY = "brnr:blockedChats";
export const BLOCKED_CHATS_FALLBACK_KEY = "brnr:blockedChats:fallback";

// Bounds long-term storage growth; oldest entries are trimmed first.
export const MAX_BLOCKED_CHATS = 200;

async function hashChatId(chatId: string): Promise<string> {
  return Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, chatId, {
    encoding: Crypto.CryptoEncoding.HEX,
  });
}

function parseHashList(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((v): v is string => typeof v === "string");
  } catch {
    return [];
  }
}

async function readBlockedHashes(): Promise<string[]> {
  let raw: string | null = null;
  try {
    raw = await SecureStore.getItemAsync(BLOCKED_CHATS_KEY);
  } catch {
    raw = null;
  }

  if (raw === null) {
    try {
      raw = await AsyncStorage.getItem(BLOCKED_CHATS_FALLBACK_KEY);
    } catch {
      raw = null;
    }
  }

  return parseHashList(raw);
}

async function writeBlockedHashes(hashes: ReadonlyArray<string>): Promise<void> {
  const value = JSON.stringify(hashes);
  await Promise.allSettled([
    SecureStore.setItemAsync(BLOCKED_CHATS_KEY, value),
    AsyncStorage.setItem(BLOCKED_CHATS_FALLBACK_KEY, value),
  ]);
}

/** Zero server round-trip: checked entirely from on-device storage. */
export async function isChatBlocked(chatId: string): Promise<boolean> {
  try {
    const hash = await hashChatId(chatId);
    const hashes = await readBlockedHashes();
    return hashes.includes(hash);
  } catch {
    return false;
  }
}

export async function blockChatLocally(chatId: string): Promise<void> {
  try {
    const hash = await hashChatId(chatId);
    const hashes = await readBlockedHashes();
    if (hashes.includes(hash)) return;
    const next = [...hashes, hash].slice(-MAX_BLOCKED_CHATS);
    await writeBlockedHashes(next);
  } catch {
    // Best-effort: local block-list persistence must never throw into the caller.
  }
}

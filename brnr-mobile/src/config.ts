import Constants from "expo-constants";
import { Platform } from "react-native";

type ExpoExtra = {
  API_BASE_URL?: string;
  WS_BASE_URL?: string;
};

function readExtra(): ExpoExtra {
  const cfg = Constants.expoConfig;
  const extra = (cfg?.extra ?? {}) as Record<string, unknown>;
  return {
    API_BASE_URL:
      typeof extra.API_BASE_URL === "string" ? extra.API_BASE_URL : undefined,
    WS_BASE_URL:
      typeof extra.WS_BASE_URL === "string" ? extra.WS_BASE_URL : undefined,
  };
}

function normalizeUrl(u: string): string {
  return u.trim().replace(/\/+$/, "");
}

// Dev defaults:
// - iOS simulator can use loopback.
// - Android emulator must use 10.0.2.2 to reach host localhost.
// - Physical devices should use API_BASE_URL/WS_BASE_URL env vars (LAN/public host).
const DEV_HOST = Platform.OS === "android" ? "10.0.2.2" : "127.0.0.1";
const DEV_API_BASE_URL = `http://${DEV_HOST}:3000`;
const DEV_WS_BASE_URL = `http://${DEV_HOST}:3000`;

const extra = readExtra();

const apiFromExtra = extra.API_BASE_URL
  ? normalizeUrl(extra.API_BASE_URL)
  : null;
const wsFromExtra = extra.WS_BASE_URL ? normalizeUrl(extra.WS_BASE_URL) : null;

const api = apiFromExtra ?? (__DEV__ ? normalizeUrl(DEV_API_BASE_URL) : null);

// Keep WS and API aligned by default; if WS isn't explicitly set, reuse API.
const ws =
  wsFromExtra ??
  apiFromExtra ??
  (__DEV__ ? normalizeUrl(DEV_WS_BASE_URL) : null);

export const CONFIG = {
  API_BASE_URL: api ?? "",
  WS_BASE_URL: ws ?? "",
} as const;

export function configIssues(): string[] {
  const issues: string[] = [];

  // In production, we require explicit config via app config "extra".
  if (!__DEV__) {
    if (!apiFromExtra) issues.push("Missing API_BASE_URL in app config extra.");
    if (!wsFromExtra) issues.push("Missing WS_BASE_URL in app config extra.");
  }

  // In dev, if someone intentionally clears them, still fail fast.
  if (!CONFIG.API_BASE_URL) issues.push("API_BASE_URL is empty.");
  if (!CONFIG.WS_BASE_URL) issues.push("WS_BASE_URL is empty.");

  // In production, enforce HTTPS/WSS to prevent cleartext traffic.
  if (!__DEV__) {
    if (CONFIG.API_BASE_URL && !/^https:\/\//i.test(CONFIG.API_BASE_URL)) {
      issues.push("API_BASE_URL must use https:// in production.");
    }
    if (CONFIG.WS_BASE_URL && !/^https:\/\//i.test(CONFIG.WS_BASE_URL)) {
      issues.push("WS_BASE_URL must use https:// in production.");
    }
  }

  return issues;
}

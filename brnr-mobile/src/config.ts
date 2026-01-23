import Constants from "expo-constants";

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

// Dev defaults.
// Simulator can use localhost. Real devices cannot; use your machine LAN IP (e.g. http://192.168.0.10:3000).
const DEV_API_BASE_URL = "http://localhost:3000";
const DEV_WS_BASE_URL = "http://localhost:3000";

const extra = readExtra();

export const CONFIG = {
  API_BASE_URL: extra.API_BASE_URL ?? DEV_API_BASE_URL,
  WS_BASE_URL: extra.WS_BASE_URL ?? DEV_WS_BASE_URL,
} as const;

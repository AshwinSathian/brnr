import type { ExpoConfig } from "expo/config";
import base from "./app.json";

/**
 * Expo will use app.config.ts when present.
 * We keep app.json as the canonical “static” config and only inject env here.
 */
export default (): { expo: ExpoConfig } => {
  const expo = base.expo as ExpoConfig;

  const API_BASE_URL = process.env.API_BASE_URL;
  const WS_BASE_URL = process.env.WS_BASE_URL;

  return {
    expo: {
      ...expo,
      extra: {
        ...(expo.extra ?? {}),
        ...(typeof API_BASE_URL === "string" ? { API_BASE_URL } : {}),
        ...(typeof WS_BASE_URL === "string" ? { WS_BASE_URL } : {}),
      },
    },
  };
};

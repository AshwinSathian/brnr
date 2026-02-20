import type { ExpoConfig } from "expo/config";
import base from "./app.json";

type BaseAppJson = { expo: ExpoConfig };

function normalizeUrl(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const trimmed = v.trim().replace(/\/+$/, "");
  return trimmed.length > 0 ? trimmed : undefined;
}

export default (): ExpoConfig => {
  const baseConfig = (base as BaseAppJson).expo;

  const api = normalizeUrl(process.env.API_BASE_URL);
  const ws = normalizeUrl(process.env.WS_BASE_URL);
  // const api = "https://api-brnr.ashwinsathian.com";
  // const ws = "https://api-brnr.ashwinsathian.com";

  return {
    ...baseConfig,
    android: {
      ...(baseConfig.android ?? {}),
      softwareKeyboardLayoutMode: "resize",
    },
    extra: {
      ...(baseConfig.extra ?? {}),
      ...(api ? { API_BASE_URL: api } : {}),
      ...(ws ? { WS_BASE_URL: ws } : {}),
    },
  };
};

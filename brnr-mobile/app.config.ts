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

  const api =
    normalizeUrl(process.env.API_BASE_URL) ??
    "https://brnr-api.ashwinsathian.com";
  const ws =
    normalizeUrl(process.env.WS_BASE_URL) ??
    "https://brnr-api.ashwinsathian.com";

  return {
    ...baseConfig,
    scheme: "brnr",
    android: {
      ...(baseConfig.android ?? {}),
      softwareKeyboardLayoutMode: "resize",
      intentFilters: [
        {
          action: "VIEW",
          autoVerify: true,
          data: [{ scheme: "brnr", host: "chat" }],
          category: ["BROWSABLE", "DEFAULT"],
        },
        {
          action: "VIEW",
          autoVerify: true,
          data: [
            {
              scheme: "https",
              host: "brnr-api.ashwinsathian.com",
              pathPrefix: "/c/",
            },
          ],
          category: ["BROWSABLE", "DEFAULT"],
        },
      ],
    },
    extra: {
      ...(baseConfig.extra ?? {}),
      ...(api ? { API_BASE_URL: api } : {}),
      ...(ws ? { WS_BASE_URL: ws } : {}),
    },
  };
};

import * as Crypto from "expo-crypto";
import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import { useCallback, useEffect, useRef, useState } from "react";
import { createBurner } from "../api/auth";
import { registerDevice } from "../api/devices";
import { getHealth } from "../api/health";
import { configIssues } from "../config";
import { getDevicePlatform, SECURESTORE_KEYS, sessionStore } from "../state/session";
import type { BannerState, BootstrapState } from "../app/types";

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}

function readString(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value,
  );
}

async function getOrCreateDeviceId(): Promise<string> {
  try {
    const existing = await SecureStore.getItemAsync(SECURESTORE_KEYS.deviceId);
    if (existing && isUuid(existing)) return existing;

    const id = Crypto.randomUUID();
    await SecureStore.setItemAsync(SECURESTORE_KEYS.deviceId, id);
    return id;
  } catch {
    return Crypto.randomUUID();
  }
}

async function tryGetNativePushToken(): Promise<string | null> {
  try {
    const perms = await Notifications.getPermissionsAsync();
    const finalPerm = perms.granted
      ? perms
      : await Notifications.requestPermissionsAsync();
    if (!finalPerm.granted) return null;

    if (Notifications.setNotificationChannelAsync) {
      await Notifications.setNotificationChannelAsync("default", {
        name: "default",
        importance: Notifications.AndroidImportance.DEFAULT,
      });
    }

    const token = await Notifications.getDevicePushTokenAsync();
    const tokenObj = isRecord(token) ? token : null;
    const data = tokenObj ? tokenObj.data : null;
    return readString(data);
  } catch {
    return null;
  }
}

function firstIssueMessage(issues: string[]): string {
  if (issues.length === 1) return issues[0];
  return issues[0] ?? "App misconfigured.";
}

export function useAppBootstrap(): {
  bootstrapState: BootstrapState;
  banner: BannerState | null;
  runBootstrap: (opts?: { clearBanner?: boolean }) => void;
  setBanner: (next: BannerState | null) => void;
} {
  const [banner, setBanner] = useState<BannerState | null>(null);
  const [bootstrapState, setBootstrapState] = useState<BootstrapState>("idle");
  const mountedRef = useRef(true);
  const runIdRef = useRef(0);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const BOOTSTRAP_TIMEOUT_MS = 12000;

  function clearBootstrapTimeout(): void {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
  }

  useEffect(() => {
    return () => {
      mountedRef.current = false;
      clearBootstrapTimeout();
    };
  }, [setBanner]);

  const runBootstrap = useCallback((opts?: { clearBanner?: boolean }) => {
    const runId = runIdRef.current + 1;
    runIdRef.current = runId;

    clearBootstrapTimeout();
    if (opts?.clearBanner ?? true) {
      setBanner(null);
    }
    setBootstrapState("loading");

    timeoutRef.current = setTimeout(() => {
      if (!mountedRef.current) return;
      if (runIdRef.current !== runId) return;
      setBootstrapState("error");
      setBanner({
        kind: "warn",
        text: "Still initializing. Tap Retry to try again.",
      });
    }, BOOTSTRAP_TIMEOUT_MS);

    (async () => {
      try {
        const issues = configIssues();
        if (issues.length > 0) {
          if (!mountedRef.current) return;
          if (runIdRef.current !== runId) return;
          clearBootstrapTimeout();
          setBootstrapState("error");
          setBanner({ kind: "error", text: firstIssueMessage(issues) });
          return;
        }

        try {
          await getHealth({ timeoutMs: 3500 });
        } catch {
          if (!mountedRef.current) return;
          if (runIdRef.current !== runId) return;
          clearBootstrapTimeout();
          setBootstrapState("error");
          setBanner({
            kind: "error",
            text: "Can't reach server. Check network, then tap Retry.",
          });
          return;
        }

        const deviceId = await getOrCreateDeviceId();
        if (!mountedRef.current) return;
        if (runIdRef.current !== runId) return;
        sessionStore.setDeviceId(deviceId);

        const burner = await createBurner();
        if (!mountedRef.current) return;
        if (runIdRef.current !== runId) return;
        const accessTokenExpiresAtMs =
          Date.now() + burner.accessExpiresInSec * 1000;
        sessionStore.setTokens(
          burner.accessToken,
          burner.refreshToken,
          accessTokenExpiresAtMs,
        );

        const nativeToken = await tryGetNativePushToken();
        if (!mountedRef.current) return;
        if (runIdRef.current !== runId) return;

        try {
          await registerDevice({
            deviceId,
            platform: getDevicePlatform(),
            ...(nativeToken ? { token: nativeToken } : {}),
          });
        } catch {
          if (!mountedRef.current) return;
          if (runIdRef.current !== runId) return;
          clearBootstrapTimeout();
          setBootstrapState("error");
          setBanner({
            kind: "error",
            text: "Couldn't register this device. Tap Retry.",
          });
          return;
        }

        if (!mountedRef.current) return;
        if (runIdRef.current !== runId) return;
        clearBootstrapTimeout();
        setBootstrapState("ready");
        setBanner(null);
      } catch {
        if (!mountedRef.current) return;
        if (runIdRef.current !== runId) return;
        clearBootstrapTimeout();
        setBootstrapState("error");
        setBanner({ kind: "error", text: "Setup failed. Tap Retry." });
      }
    })();
  }, []);

  useEffect(() => {
    runBootstrap();
  }, [runBootstrap]);

  return { banner, bootstrapState, runBootstrap, setBanner };
}

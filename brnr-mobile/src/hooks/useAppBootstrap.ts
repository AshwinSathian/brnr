import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import { useCallback, useEffect, useRef, useState } from "react";
import { createBurner } from "../api/auth";
import { registerDevice } from "../api/devices";
import { getHealth } from "../api/health";
import { CONFIG, configIssues } from "../config";
import { getDevicePlatform, SECURESTORE_KEYS, sessionStore } from "../state/session";
import type { BannerState, BootstrapState } from "../app/types";
import { Copy } from "../styles/microcopy";
import { getNativePushToken, persistWakeToken } from "../utils/notifications";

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

function firstIssueMessage(issues: string[]): string {
  if (issues.length === 1) return issues[0];
  return issues[0] ?? Copy.errors.appMisconfigured;
}

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  timeoutMessage: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(timeoutMessage)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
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
  const bootstrapInFlightRef = useRef(false);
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
    if (bootstrapInFlightRef.current) return;

    const runId = runIdRef.current + 1;
    runIdRef.current = runId;
    bootstrapInFlightRef.current = true;

    clearBootstrapTimeout();
    if (opts?.clearBanner ?? true) {
      setBanner(null);
    }
    setBootstrapState("loading");

    timeoutRef.current = setTimeout(() => {
      if (!mountedRef.current) return;
      if (runIdRef.current !== runId) return;
      // Invalidate this run so stale async work can't overwrite the timeout error.
      runIdRef.current = runId + 1;
      bootstrapInFlightRef.current = false;
      setBootstrapState("error");
      setBanner({
        kind: "warn",
        text: Copy.errors.stillInitializingRetry,
      });
    }, BOOTSTRAP_TIMEOUT_MS);

    (async () => {
      try {
        const issues = configIssues();
        if (issues.length > 0) {
          if (!mountedRef.current) return;
          if (runIdRef.current !== runId) return;
          clearBootstrapTimeout();
          bootstrapInFlightRef.current = false;
          setBootstrapState("error");
          setBanner({ kind: "error", text: firstIssueMessage(issues) });
          return;
        }

        if (__DEV__) {
          console.debug("[bootstrap] api_base_url", CONFIG.API_BASE_URL);
          console.debug("[bootstrap] ws_base_url", CONFIG.WS_BASE_URL);
        }

        try {
          await getHealth({ timeoutMs: 3500 });
        } catch {
          if (!mountedRef.current) return;
          if (runIdRef.current !== runId) return;
          clearBootstrapTimeout();
          bootstrapInFlightRef.current = false;
          setBootstrapState("error");
          setBanner({
            kind: "error",
            text: Copy.errors.cannotReachServer,
          });
          return;
        }

        const deviceId = await getOrCreateDeviceId();
        if (!mountedRef.current) return;
        if (runIdRef.current !== runId) return;
        sessionStore.setDeviceId(deviceId);

        const burner = await withTimeout(
          createBurner(),
          6000,
          "BURNER_REQUEST_TIMEOUT",
        );
        if (!mountedRef.current) return;
        if (runIdRef.current !== runId) return;
        const accessTokenExpiresAtMs =
          Date.now() + burner.accessExpiresInSec * 1000;
        sessionStore.setTokens(
          burner.accessToken,
          burner.refreshToken,
          accessTokenExpiresAtMs,
        );

        // Push token is optional. On some Android emulators this call can stall.
        const nativeToken = await withTimeout(
          getNativePushToken(),
          2500,
          "PUSH_TOKEN_TIMEOUT",
        ).catch(() => null);
        if (!mountedRef.current) return;
        if (runIdRef.current !== runId) return;

        try {
          const registerRes = await withTimeout(
            registerDevice({
              deviceId,
              platform: getDevicePlatform(),
              ...(nativeToken ? { token: nativeToken } : {}),
            }),
            6000,
            "REGISTER_DEVICE_TIMEOUT",
          );
          if (typeof registerRes.wakeToken === "string" && registerRes.wakeToken.length > 0) {
            await persistWakeToken(registerRes.wakeToken);
          }
        } catch (err) {
          if (__DEV__) {
            const msg = err instanceof Error ? err.message : String(err);
            console.warn("[bootstrap] register_device_failed_nonfatal", msg);
          } else {
            if (!mountedRef.current) return;
            if (runIdRef.current !== runId) return;
            clearBootstrapTimeout();
            bootstrapInFlightRef.current = false;
            setBootstrapState("error");
            setBanner({
              kind: "error",
              text: Copy.errors.couldntRegisterDevice,
            });
            return;
          }
        }

        if (!mountedRef.current) return;
        if (runIdRef.current !== runId) return;
        clearBootstrapTimeout();
        bootstrapInFlightRef.current = false;
        setBootstrapState("ready");

        if (__DEV__) {
          setBanner({
            kind: "warn",
            text: "Push setup may be unavailable on this runtime.",
          });
        } else {
          setBanner(null);
        }
      } catch {
        if (!mountedRef.current) return;
        if (runIdRef.current !== runId) return;
        clearBootstrapTimeout();
        bootstrapInFlightRef.current = false;
        setBootstrapState("error");
        setBanner({ kind: "error", text: Copy.errors.setupFailedTapRetry });
      }
    })();
  }, []);

  useEffect(() => {
    runBootstrap();
  }, [runBootstrap]);

  return { banner, bootstrapState, runBootstrap, setBanner };
}

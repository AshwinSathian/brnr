import { refreshTokens } from "../api/auth";
import { sessionStore } from "../state/session";

const DEFAULT_MIN_TTL_MS = 60_000;

export type EnsureFreshAccessTokenParams = Readonly<{
  nowMs?: number;
  minTtlMs?: number;
}>;

export type EnsureFreshAccessTokenResult = Readonly<{
  ok: boolean;
  refreshed: boolean;
  accessToken: string | null;
  error?: unknown;
}>;

export async function ensureFreshAccessToken(
  params: EnsureFreshAccessTokenParams = {},
): Promise<EnsureFreshAccessTokenResult> {
  const nowMs = params.nowMs ?? Date.now();
  const minTtlMs = params.minTtlMs ?? DEFAULT_MIN_TTL_MS;
  const snap = sessionStore.getSnapshot();

  if (!snap.accessToken) {
    return { ok: true, refreshed: false, accessToken: null };
  }

  const shouldRefresh =
    snap.accessTokenExpiresAtMs === null ||
    snap.accessTokenExpiresAtMs - nowMs <= minTtlMs;

  if (!shouldRefresh) {
    return { ok: true, refreshed: false, accessToken: snap.accessToken };
  }

  if (!snap.refreshToken) {
    return {
      ok: false,
      refreshed: false,
      accessToken: snap.accessToken,
      error: new Error("MISSING_REFRESH_TOKEN"),
    };
  }

  try {
    const refreshed = await refreshTokens(snap.refreshToken);
    const refreshedNowMs = Date.now();
    const accessTokenExpiresAtMs =
      refreshedNowMs + refreshed.accessExpiresInSec * 1000;
    sessionStore.setTokens(
      refreshed.accessToken,
      refreshed.refreshToken,
      accessTokenExpiresAtMs,
    );
    return { ok: true, refreshed: true, accessToken: refreshed.accessToken };
  } catch (error) {
    return {
      ok: false,
      refreshed: false,
      accessToken: snap.accessToken,
      error,
    };
  }
}


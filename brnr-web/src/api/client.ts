import type { BrnrBurnerResponseDto } from "@brnr/contracts";
import { DevicePlatform } from "@brnr/contracts";
import { getDeviceId } from "../crypto/e2ee";

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? "";
const AUTH_KEY = "brnr.web.auth";
/** Holds the userId the device is registered under; a new burner needs a new registration. */
const REGISTERED_KEY = "brnr.web.device.registered";
/** Refresh when less than this is left, so a token never expires mid-request. */
const REFRESH_MARGIN_MS = 60_000;

type Session = {
  userId: string;
  accessToken: string;
  refreshToken: string;
  /** Epoch ms, from accessExpiresInSec at receipt. */
  accessExpiresAt: number;
};

function read(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null; // storage unavailable: tokens live in memory only
  }
}

function write(key: string, value: string | null): void {
  try {
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, value);
  } catch { /* storage unavailable */ }
}

function load(): Session | null {
  try {
    const s = JSON.parse(read(AUTH_KEY) ?? "null") as Session | null;
    return s && typeof s.accessToken === "string" && typeof s.refreshToken === "string" ? s : null;
  } catch {
    return null;
  }
}

let session: Session | null = load();
/** Mirrors REGISTERED_KEY, so a browser without sessionStorage registers once. */
let registeredUserId: string | null = read(REGISTERED_KEY);
let renewing: Promise<string> | null = null;

function save(t: BrnrBurnerResponseDto): Session {
  session = {
    userId: t.userId,
    accessToken: t.accessToken,
    refreshToken: t.refreshToken,
    accessExpiresAt: Date.now() + t.accessExpiresInSec * 1000,
  };
  write(AUTH_KEY, JSON.stringify(session));
  return session;
}

export function clearTokens(): void {
  session = null;
  write(AUTH_KEY, null);
}

type RequestOptions = {
  method: "GET" | "POST";
  path: string;
  body?: unknown;
  auth?: boolean;
};

async function request<T>(opts: RequestOptions, accessToken: string | null): Promise<T> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (accessToken) headers["Authorization"] = `Bearer ${accessToken}`;

  const res = await fetch(`${API_BASE}/v1/${opts.path.replace(/^\/+/, "")}`, {
    method: opts.method,
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    // A hung request would hold the shared token renewal, and every caller with it.
    signal: AbortSignal.timeout(15_000),
  });

  const text = await res.text();
  if (!res.ok) {
    throw Object.assign(new Error(`HTTP_${res.status}`), { status: res.status });
  }
  return (text ? JSON.parse(text) : null) as T;
}

const statusOf = (e: unknown) => (e as { status?: number }).status;

async function registerDevice(s: Session): Promise<void> {
  if (registeredUserId === s.userId) return;
  await request(
    {
      method: "POST",
      path: "devices/register",
      body: { deviceId: await getDeviceId(), platform: DevicePlatform.Web },
    },
    s.accessToken,
  );
  registeredUserId = s.userId;
  write(REGISTERED_KEY, s.userId);
}

async function renew(): Promise<string> {
  let s = session;
  if (s && s.accessExpiresAt - Date.now() <= REFRESH_MARGIN_MS) {
    try {
      s = save(
        await request<BrnrBurnerResponseDto>(
          { method: "POST", path: "auth/refresh", body: { refreshToken: s.refreshToken } },
          null,
        ),
      );
    } catch (e) {
      // 401: the refresh token is expired or its family was revoked (reuse
      // detection, e.g. a duplicated tab). Start over as a new burner.
      // Anything else (offline, 5xx) keeps the tokens for the next try.
      if (statusOf(e) !== 401) throw e;
      clearTokens();
      s = null;
    }
  }
  s ??= save(await request<BrnrBurnerResponseDto>({ method: "POST", path: "auth/burner" }, null));
  await registerDevice(s);
  return s.accessToken;
}

/**
 * An access token valid for at least another minute, with this browser's
 * device registered under its userId. Concurrent callers share one renewal,
 * because refresh tokens rotate and a parallel refresh revokes the family.
 */
export function getFreshAccessToken(): Promise<string> {
  const s = session;
  if (s && s.accessExpiresAt - Date.now() > REFRESH_MARGIN_MS && registeredUserId === s.userId) {
    return Promise.resolve(s.accessToken);
  }
  renewing ??= renew().finally(() => {
    renewing = null;
  });
  return renewing;
}

/** Boot: make sure this tab has a usable burner identity. */
export async function ensureAuth(): Promise<void> {
  await getFreshAccessToken();
}

export async function apiRequest<T>(opts: RequestOptions): Promise<T> {
  if (!opts.auth) return request<T>(opts, null);
  const token = await getFreshAccessToken();
  try {
    return await request<T>(opts, token);
  } catch (e) {
    if (statusOf(e) !== 401) throw e;
    // The server disagrees with our expiry clock: force one refresh and retry.
    if (session?.accessToken === token) session.accessExpiresAt = 0;
    return request<T>(opts, await getFreshAccessToken());
  }
}

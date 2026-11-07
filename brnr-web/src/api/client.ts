import type { BrnrBurnerResponseDto } from "@brnr/contracts";
import { DevicePlatform } from "@brnr/contracts";

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? "";
const AUTH_KEY = "brnr.web.auth";
/**
 * `userId:deviceId` pairs already registered. Device identities are per chat (D3), and a new
 * burner needs each chat's device registered again (D23).
 */
const REGISTERED_KEY = "brnr.web.devices.registered";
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
const registered = new Set<string>(
  (() => {
    try {
      return JSON.parse(read(REGISTERED_KEY) ?? "[]") as string[];
    } catch {
      return [];
    }
  })(),
);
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

function clearTokens(): void {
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
    // The API's own 503 says BUSY (storage nearly full); any other 503 is an outage.
    const busy = res.status === 503 && /"BUSY"/.test(text);
    throw Object.assign(new Error(`HTTP_${res.status}`), { status: res.status, busy });
  }
  return (text ? JSON.parse(text) : null) as T;
}

const statusOf = (e: unknown) => (e as { status?: number } | null)?.status;

/** Why an API call failed, in words a person can act on (UX-11): busy (rate limited, or 503
 * when BRNR's storage is nearly full), or unreachable. */
export function apiErrorKind(e: unknown): "busy" | "offline" {
  return statusOf(e) === 429 || (e as { busy?: boolean } | null)?.busy === true ? "busy" : "offline";
}

/** Waits before the 2nd and 3rd burner mint. */
const MINT_BACKOFF_MS = [1_000, 3_000];

/**
 * Sign-in is lazy (WQ-4): the first action that needs the API mints the burner. A dropped
 * connection or a 502/503/504 is tried twice more; anything else is not.
 */
async function mintBurner(): Promise<BrnrBurnerResponseDto> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await request<BrnrBurnerResponseDto>({ method: "POST", path: "auth/burner" }, null);
    } catch (e) {
      const status = statusOf(e);
      // Each try costs one of the IP's 5 mints a minute: only gateway errors and quick drops
      // (fetch's TypeError) retry. A 15 s timeout doesn't: three would hold the spinner ~50 s.
      const retry = status === undefined ? e instanceof TypeError : [502, 503, 504].includes(status);
      if (attempt >= MINT_BACKOFF_MS.length || !retry) throw e;
      await new Promise((r) => setTimeout(r, MINT_BACKOFF_MS[attempt]));
    }
  }
}

function remember(userId: string, deviceId: string): void {
  registered.add(`${userId}:${deviceId}`);
  write(REGISTERED_KEY, JSON.stringify([...registered].slice(-50)));
}

/** POST /v1/chats registers the creator's chat device itself (D23). */
export function markDeviceRegistered(deviceId: string): void {
  if (session) remember(session.userId, deviceId);
}

/**
 * A fresh access token with this chat's device registered under its burner. Before every
 * hello: a refresh 401 mints a new burner, which has no devices yet.
 */
export async function tokenForDevice(deviceId: string, opts: { reregister?: boolean } = {}): Promise<string> {
  const token = await getFreshAccessToken();
  const s = session;
  if (!s) return token;
  if (opts.reregister) registered.delete(`${s.userId}:${deviceId}`);
  if (registered.has(`${s.userId}:${deviceId}`)) return token;
  await request(
    { method: "POST", path: "devices/register", body: { deviceId, platform: DevicePlatform.Web } },
    token,
  );
  remember(s.userId, deviceId);
  return token;
}

/** The server refused our token: the next call refreshes. */
export function expireToken(token: string): void {
  if (session?.accessToken === token) session.accessExpiresAt = 0;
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
  s ??= save(await mintBurner());
  return s.accessToken;
}

/**
 * An access token valid for at least another minute. Concurrent callers share one renewal,
 * because refresh tokens rotate and a parallel refresh revokes the family.
 */
export function getFreshAccessToken(): Promise<string> {
  const s = session;
  if (s && s.accessExpiresAt - Date.now() > REFRESH_MARGIN_MS) {
    return Promise.resolve(s.accessToken);
  }
  renewing ??= renew().finally(() => {
    renewing = null;
  });
  return renewing;
}

export async function apiRequest<T>(opts: RequestOptions): Promise<T> {
  if (!opts.auth) return request<T>(opts, null);
  const token = await getFreshAccessToken();
  try {
    return await request<T>(opts, token);
  } catch (e) {
    if (statusOf(e) !== 401) throw e;
    // The server disagrees with our expiry clock: force one refresh and retry.
    expireToken(token);
    return request<T>(opts, await getFreshAccessToken());
  }
}

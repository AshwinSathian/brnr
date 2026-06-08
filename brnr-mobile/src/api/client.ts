import { BRNR_AUTH_ROUTES, type BrnrRefreshResponseDto } from "@brnr/contracts";
import { CONFIG } from "../config";
import { sessionStore } from "../state/session";

type HttpMethod = "GET" | "POST" | "PATCH";

type RequestOptions = Readonly<{
  method: HttpMethod;
  path: string;
  body?: unknown;
  auth?: boolean;
}>;

type Json =
  | Record<string, unknown>
  | Array<unknown>
  | string
  | number
  | boolean
  | null;

type RequestError = Error & {
  status?: number;
  json?: unknown;
};

async function parseJsonSafe(res: Response): Promise<Json | null> {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as Json;
  } catch {
    return null;
  }
}

async function requestOnce<T>(opts: RequestOptions): Promise<T> {
  const url = `${CONFIG.API_BASE_URL.replace(/\/+$/, "")}/v1/${opts.path.replace(/^\/+/, "")}`;

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };

  if (opts.auth) {
    const access = sessionStore.getSnapshot().accessToken;
    if (access) headers.Authorization = `Bearer ${access}`;
  }

  const res = await fetch(url, {
    method: opts.method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });

  const json = (await parseJsonSafe(res)) as unknown;

  if (!res.ok) {
    const err: RequestError = new Error(`HTTP_${res.status}`);
    err.status = res.status;
    err.json = json;
    throw err;
  }

  return json as T;
}

function authPath(...parts: string[]): string {
  return [BRNR_AUTH_ROUTES.root, ...parts].join("/");
}

async function refreshTokens(
  refreshToken: string,
): Promise<BrnrRefreshResponseDto> {
  return requestOnce<BrnrRefreshResponseDto>({
    method: "POST",
    path: authPath(BRNR_AUTH_ROUTES.refresh),
    auth: false,
    body: { refreshToken },
  });
}

export async function apiRequest<T>(opts: RequestOptions): Promise<T> {
  try {
    return await requestOnce<T>(opts);
  } catch (e) {
    const status = (e as RequestError).status;

    if (opts.auth && status === 401) {
      const snap = sessionStore.getSnapshot();
      if (!snap.refreshToken) throw e;

      const refreshed = await refreshTokens(snap.refreshToken);
      const accessTokenExpiresAtMs =
        Date.now() + refreshed.accessExpiresInSec * 1000;
      sessionStore.setTokens(
        refreshed.accessToken,
        refreshed.refreshToken,
        accessTokenExpiresAtMs,
      );

      return await requestOnce<T>(opts);
    }

    throw e;
  }
}

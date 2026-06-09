const API_BASE = import.meta.env.VITE_API_BASE_URL ?? "";

type AuthStore = {
  accessToken: string | null;
  refreshToken: string | null;
};

// In-memory auth (mirrors mobile tokenManager)
let _auth: AuthStore = { accessToken: null, refreshToken: null };

export function setTokens(access: string, refresh: string): void {
  _auth = { accessToken: access, refreshToken: refresh };
  sessionStorage.setItem("brnr.web.access", access);
  sessionStorage.setItem("brnr.web.refresh", refresh);
}

export function loadPersistedTokens(): boolean {
  const access = sessionStorage.getItem("brnr.web.access");
  const refresh = sessionStorage.getItem("brnr.web.refresh");
  if (access && refresh) {
    _auth = { accessToken: access, refreshToken: refresh };
    return true;
  }
  return false;
}

export function getAccessToken(): string | null {
  return _auth.accessToken;
}

export function clearTokens(): void {
  _auth = { accessToken: null, refreshToken: null };
  sessionStorage.removeItem("brnr.web.access");
  sessionStorage.removeItem("brnr.web.refresh");
}

type RequestOptions = {
  method: "GET" | "POST";
  path: string;
  body?: unknown;
  auth?: boolean;
};

async function requestOnce<T>(opts: RequestOptions): Promise<T> {
  const url = `${API_BASE}/v1/${opts.path.replace(/^\/+/, "")}`;
  const headers: Record<string, string> = { "Content-Type": "application/json" };

  if (opts.auth && _auth.accessToken) {
    headers["Authorization"] = `Bearer ${_auth.accessToken}`;
  }

  const res = await fetch(url, {
    method: opts.method,
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });

  const text = await res.text();
  const json = text ? (JSON.parse(text) as unknown) : null;

  if (!res.ok) {
    const err = Object.assign(new Error(`HTTP_${res.status}`), {
      status: res.status,
    });
    throw err;
  }

  return json as T;
}

export async function apiRequest<T>(opts: RequestOptions): Promise<T> {
  try {
    return await requestOnce<T>(opts);
  } catch (e) {
    if (opts.auth && (e as { status?: number }).status === 401 && _auth.refreshToken) {
      const refreshed = await requestOnce<{
        accessToken: string;
        refreshToken: string;
      }>({
        method: "POST",
        path: "auth/refresh",
        body: { refreshToken: _auth.refreshToken },
      });
      setTokens(refreshed.accessToken, refreshed.refreshToken);
      return requestOnce<T>(opts);
    }
    throw e;
  }
}

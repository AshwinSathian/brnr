import { beforeEach, describe, expect, it, vi } from "vitest";

class MemoryStorage {
  private store = new Map<string, string>();
  getItem(k: string): string | null {
    return this.store.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.store.set(k, v);
  }
  removeItem(k: string): void {
    this.store.delete(k);
  }
}

type Call = { path: string; body: unknown; auth: string | null };
let calls: Call[];
let refreshStatus: number;

function tokens(userId: string, n: number) {
  return {
    userId,
    accessToken: `access-${userId}-${n}`,
    refreshToken: `refresh-${userId}-${n}`,
    accessExpiresInSec: 900,
    refreshExpiresInSec: 86_400,
  };
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status });
}

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal("sessionStorage", new MemoryStorage());
  calls = [];
  refreshStatus = 200;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const path = url.replace(/^.*\/v1\//, "");
    const auth = (init.headers as Record<string, string>).Authorization ?? null;
    calls.push({ path, body: init.body ? JSON.parse(init.body as string) : undefined, auth });
    await new Promise((r) => setTimeout(r, 5));
    if (path === "auth/burner") return json(201, tokens("user-new", 1));
    if (path === "auth/refresh") {
      return refreshStatus === 200 ? json(200, tokens("user-old", 2)) : json(refreshStatus, {});
    }
    if (path === "devices/register") return json(201, { registered: true });
    return json(404, {});
  });
});

/** Persists a session for user-old whose access token expires in `inMs`. */
function persistSession(inMs: number) {
  sessionStorage.setItem(
    "brnr.web.auth",
    JSON.stringify({
      userId: "user-old",
      accessToken: "access-user-old-1",
      refreshToken: "refresh-user-old-1",
      accessExpiresAt: Date.now() + inMs,
    }),
  );
}

describe("getFreshAccessToken", () => {
  it("mints one burner for concurrent first calls, and registers no device", async () => {
    const { getFreshAccessToken } = await import("./client");
    const [a, b] = await Promise.all([getFreshAccessToken(), getFreshAccessToken()]);
    expect(a).toBe("access-user-new-1");
    expect(b).toBe(a);
    expect(calls.map((c) => c.path)).toEqual(["auth/burner"]);
  });

  it("returns a fresh token without any request", async () => {
    persistSession(10 * 60_000);
    const { getFreshAccessToken } = await import("./client");
    expect(await getFreshAccessToken()).toBe("access-user-old-1");
    expect(calls).toEqual([]);
  });

  it("refreshes once for concurrent calls when under 60 s remain", async () => {
    persistSession(30_000);
    const { getFreshAccessToken } = await import("./client");
    const [a, b] = await Promise.all([getFreshAccessToken(), getFreshAccessToken()]);
    expect(a).toBe("access-user-old-2");
    expect(b).toBe(a);
    expect(calls.map((c) => c.path)).toEqual(["auth/refresh"]);
    expect(calls[0]?.body).toEqual({ refreshToken: "refresh-user-old-1" });
  });

  it("on a refresh 401, mints a new burner", async () => {
    persistSession(-1);
    refreshStatus = 401;
    const { getFreshAccessToken } = await import("./client");
    expect(await getFreshAccessToken()).toBe("access-user-new-1");
    expect(calls.map((c) => c.path)).toEqual(["auth/refresh", "auth/burner"]);
  });

  it("keeps the session when a refresh fails for another reason", async () => {
    persistSession(-1);
    refreshStatus = 503;
    const { getFreshAccessToken } = await import("./client");
    await expect(getFreshAccessToken()).rejects.toThrow("HTTP_503");
    expect(calls.map((c) => c.path)).toEqual(["auth/refresh"]);
    expect((JSON.parse(sessionStorage.getItem("brnr.web.auth")!) as { refreshToken: string }).refreshToken).toBe(
      "refresh-user-old-1",
    );
  });
});

describe("tokenForDevice (D23)", () => {
  it("registers each chat device once per burner, without a device name", async () => {
    persistSession(10 * 60_000);
    const { tokenForDevice } = await import("./client");
    await tokenForDevice("chat-device-a");
    await tokenForDevice("chat-device-a");
    await tokenForDevice("chat-device-b");
    expect(calls.map((c) => [c.path, (c.body as { deviceId?: string })?.deviceId])).toEqual([
      ["devices/register", "chat-device-a"],
      ["devices/register", "chat-device-b"],
    ]);
    expect(calls[0]?.body).toEqual({ deviceId: "chat-device-a", platform: "web" });
  });

  it("registers again under the new burner after a refresh 401", async () => {
    persistSession(10 * 60_000);
    const { tokenForDevice, expireToken } = await import("./client");
    await tokenForDevice("chat-device-a");
    refreshStatus = 401;
    expireToken("access-user-old-1");
    expect(await tokenForDevice("chat-device-a")).toBe("access-user-new-1");
    expect(calls.map((c) => c.path)).toEqual([
      "devices/register",
      "auth/refresh",
      "auth/burner",
      "devices/register",
    ]);
    expect(calls[3]?.auth).toBe("Bearer access-user-new-1");
  });

  it("registers again when asked (the server forgot the device)", async () => {
    persistSession(10 * 60_000);
    const { tokenForDevice, markDeviceRegistered } = await import("./client");
    markDeviceRegistered("chat-device-a");
    await tokenForDevice("chat-device-a");
    expect(calls).toEqual([]);
    await tokenForDevice("chat-device-a", { reregister: true });
    expect(calls.map((c) => c.path)).toEqual(["devices/register"]);
  });
});

describe("apiRequest", () => {
  it("retries once with a refreshed token when the server says 401", async () => {
    persistSession(10 * 60_000);
    let first = true;
    const base = fetch;
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      if (url.endsWith("/v1/chats/x") && first) {
        first = false;
        return json(401, {});
      }
      if (url.endsWith("/v1/chats/x")) return json(200, { ok: true });
      return base(url, init);
    });
    const { apiRequest } = await import("./client");
    expect(await apiRequest({ method: "GET", path: "chats/x", auth: true })).toEqual({ ok: true });
    expect(calls.map((c) => c.path)).toEqual(["auth/refresh"]);
  });
});

describe("lazy sign-in (WQ-4, UX-11)", () => {
  it("retries a burner mint that fails on the network or a 5xx, with backoff", async () => {
    vi.useFakeTimers();
    let fails = 2;
    const base = fetch;
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      if (url.endsWith("/v1/auth/burner") && fails-- > 0) {
        calls.push({ path: "auth/burner", body: undefined, auth: null });
        if (fails === 1) throw new TypeError("Failed to fetch");
        return json(503, {});
      }
      return base(url, init);
    });
    const { getFreshAccessToken } = await import("./client");
    const token = getFreshAccessToken();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await token).toBe("access-user-new-1");
    expect(calls.map((c) => c.path)).toEqual(["auth/burner", "auth/burner", "auth/burner"]);
    vi.useRealTimers();
  });

  it("does not retry a 429, and says it was rate limited", async () => {
    const base = fetch;
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      if (url.endsWith("/v1/auth/burner")) {
        calls.push({ path: "auth/burner", body: undefined, auth: null });
        return json(429, {});
      }
      return base(url, init);
    });
    const { getFreshAccessToken, apiErrorKind } = await import("./client");
    const err = await getFreshAccessToken().catch((e: unknown) => e);
    expect(apiErrorKind(err)).toBe("busy");
    expect(calls).toHaveLength(1);
    expect(apiErrorKind(new TypeError("Failed to fetch"))).toBe("offline");
    expect(apiErrorKind(Object.assign(new Error("HTTP_503"), { status: 503 }))).toBe("offline");
    expect(apiErrorKind(Object.assign(new Error("HTTP_503"), { status: 503, busy: true }))).toBe("busy");
  });

  it("gives up after three tries", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", () => {
      calls.push({ path: "auth/burner", body: undefined, auth: null });
      return Promise.resolve(json(502, {}));
    });
    const { getFreshAccessToken } = await import("./client");
    const token = getFreshAccessToken().catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await token).toMatchObject({ status: 502 });
    expect(calls).toHaveLength(3);
    vi.useRealTimers();
  });

  it("does not retry a timeout or a 500", async () => {
    for (const fail of [() => Promise.reject(new DOMException("t", "TimeoutError")), () => Promise.resolve(json(500, {}))]) {
      calls = [];
      vi.resetModules();
      vi.stubGlobal("fetch", async () => {
        calls.push({ path: "auth/burner", body: undefined, auth: null });
        return fail();
      });
      const { getFreshAccessToken } = await import("./client");
      await getFreshAccessToken().catch(() => undefined);
      expect(calls).toHaveLength(1);
    }
  });
});

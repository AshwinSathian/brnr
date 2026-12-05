import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiErrorKind, apiPost } from "./client";

type Call = { url: string; init: RequestInit };
let calls: Call[];
let reply: () => Response | Promise<Response>;

beforeEach(() => {
  calls = [];
  reply = () => new Response(JSON.stringify({ ok: true }), { status: 200 });
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return Promise.resolve(reply());
  });
});

describe("apiPost (cf-backend plan: no sign-in, this origin)", () => {
  it("POSTs JSON to /v1 on this origin, with no token, and returns the body", async () => {
    expect(await apiPost("chats/availability", { code: "abc" })).toEqual({ ok: true });
    expect(calls).toHaveLength(1);
    const [{ url, init }] = calls as [Call];
    expect(url).toBe("/v1/chats/availability");
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({ "Content-Type": "application/json" });
    expect(init.body).toBe(JSON.stringify({ code: "abc" }));
  });

  it("an empty body is null", async () => {
    reply = () => new Response(null, { status: 201 });
    expect(await apiPost("chats", {})).toBeNull();
  });

  it("a refusal throws with its status; only 429 and BRNR's own 503 BUSY read as busy", async () => {
    for (const [status, body, kind] of [
      [429, '{"code":"RATE_LIMITED"}', "busy"],
      [503, '{"code":"BUSY"}', "busy"],
      [503, '{"code":"UNAVAILABLE"}', "offline"],
      [500, '{"error":"internal"}', "offline"],
    ] as const) {
      reply = () => new Response(body, { status });
      const err: unknown = await apiPost("chats", {}).catch((e: unknown) => e);
      expect(err).toMatchObject({ message: `HTTP_${status}`, status });
      expect(apiErrorKind(err)).toBe(kind);
    }
  });

  it("does not retry, and a dropped connection reads as offline", async () => {
    reply = () => Promise.reject(new TypeError("Failed to fetch"));
    const err: unknown = await apiPost("chats", {}).catch((e: unknown) => e);
    expect(calls).toHaveLength(1);
    expect(apiErrorKind(err)).toBe("offline");
    expect(apiErrorKind(Object.assign(new Error("HTTP_503"), { status: 503 }))).toBe("offline");
    expect(apiErrorKind(Object.assign(new Error("HTTP_503"), { status: 503, busy: true }))).toBe("busy");
  });
});

jest.mock("../config", () => ({ CONFIG: { API_BASE_URL: "https://api.test" } }));

import { classifyHealth } from "./health";

describe("classifyHealth", () => {
  it("treats the API's real answer as up", () => {
    expect(classifyHealth(200, { status: "ok", checks: { redis: "ok" } })).toBeNull();
  });

  it("treats a degraded API, a Worker SERVER_DOWN and junk as server down", () => {
    expect(classifyHealth(503, { code: "SERVER_DOWN" })).toBe("server-down");
    expect(classifyHealth(200, null)).toBe("server-down");
    expect(classifyHealth(200, { ok: true })).toBe("server-down");
  });

  it("tells a degraded API (it answered, but is unwell) apart from one that is off", () => {
    expect(classifyHealth(503, { status: "degraded", checks: { redis: "down" } })).toBe("degraded");
  });

  it("recognises the shared daily limit", () => {
    expect(classifyHealth(503, { code: "DAILY_LIMIT" })).toBe("daily-limit");
  });
});

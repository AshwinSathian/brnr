import { CONFIG } from "../config";

/** Why BRNR can't be reached. "device-offline" covers any request that got no answer at all. */
export type HealthFailure = "device-offline" | "server-down" | "daily-limit";

export class HealthError extends Error {
  constructor(readonly reason: HealthFailure) {
    super(reason);
    this.name = "HealthError";
  }
}

/**
 * Maps a /v1/health answer to a failure, or null when BRNR is up. The API answers
 * `{status:"ok"}` (200) or `{status:"degraded"}` (503); the edge Worker answers for a machine
 * that is off with a 503 JSON body whose `code` is SERVER_DOWN or DAILY_LIMIT.
 */
export function classifyHealth(status: number, body: unknown): HealthFailure | null {
  const b = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
  if (status >= 200 && status < 300 && b.status === "ok") return null;
  if (b.code === "DAILY_LIMIT") return "daily-limit";
  return "server-down";
}

export async function getHealth(opts?: { timeoutMs?: number }): Promise<void> {
  const timeoutMs = opts?.timeoutMs ?? 4000;
  const url = `${CONFIG.API_BASE_URL.replace(/\/+$/, "")}/v1/health`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let res: Response;
  try {
    res = await fetch(url, { method: "GET", signal: controller.signal });
  } catch {
    // With the edge Worker in front, a machine that is off still gets an answer, so no answer
    // at all means this phone's connection (or the network it's on).
    throw new HealthError("device-offline");
  } finally {
    clearTimeout(timer);
  }

  const body = (await res.json().catch(() => null)) as unknown;
  const failure = classifyHealth(res.status, body);
  if (failure) throw new HealthError(failure);
}

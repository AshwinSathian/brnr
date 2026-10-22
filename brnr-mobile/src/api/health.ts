import { CONFIG } from "../config";

/**
 * Why BRNR can't be reached. "device-offline" is a request that failed outright; a timeout counts
 * as "server-down", because a slow or hung server looks the same from here.
 */
export type HealthFailure = "device-offline" | "server-down" | "degraded" | "daily-limit";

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
  if (b.status === "degraded") return "degraded";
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
    // With the edge Worker in front, a machine that is off still gets an answer, so a request
    // that fails outright means this phone's connection (or the network it's on).
    throw new HealthError(controller.signal.aborted ? "server-down" : "device-offline");
  } finally {
    clearTimeout(timer);
  }

  const body = (await res.json().catch(() => null)) as unknown;
  const failure = classifyHealth(res.status, body);
  if (failure) throw new HealthError(failure);
}

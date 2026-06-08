import { CONFIG } from "../config";

type HealthResponse = Readonly<{ ok: true }>;

function isHealthResponse(value: unknown): value is HealthResponse {
  if (typeof value !== "object" || value === null) return false;
  return "ok" in value && value.ok === true;
}

export async function getHealth(opts?: {
  timeoutMs?: number;
}): Promise<HealthResponse> {
  const timeoutMs = opts?.timeoutMs ?? 4000;

  const url = `${CONFIG.API_BASE_URL.replace(/\/+$/, "")}/v1/health`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, {
      method: "GET",
      signal: controller.signal,
    });

    if (!res.ok) throw new Error(`HTTP_${res.status}`);

    const json = (await res.json()) as unknown;
    if (!isHealthResponse(json)) {
      throw new Error("BAD_HEALTH_RESPONSE");
    }

    return json as HealthResponse;
  } finally {
    clearTimeout(timer);
  }
}

import { CONFIG } from "../config";

type HealthResponse = Readonly<{ ok: true }>;

export async function getHealth(opts?: {
  timeoutMs?: number;
}): Promise<HealthResponse> {
  const timeoutMs = opts?.timeoutMs ?? 4000;

  const url = `${CONFIG.API_BASE_URL.replace(/\/+$/, "")}/health`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, {
      method: "GET",
      signal: controller.signal,
    });

    if (!res.ok) throw new Error(`HTTP_${res.status}`);

    const json = (await res.json()) as unknown;
    if (!json || typeof json !== "object" || (json as any).ok !== true) {
      throw new Error("BAD_HEALTH_RESPONSE");
    }

    return json as HealthResponse;
  } finally {
    clearTimeout(timer);
  }
}

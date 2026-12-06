/**
 * BRNR's API, on this origin (cf-backend plan): `/v1/...` POSTs with a JSON body. There is no
 * sign-in; a seat's secret, in the body, is the only proof a request needs.
 */
export async function apiPost<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`/v1/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    // A hung request would hold the spinner with it.
    signal: AbortSignal.timeout(15_000),
  });

  const text = await res.text();
  if (!res.ok) {
    // The API's own 503 says BUSY (the day's new chats are used up); any other 503 is an outage.
    const busy = res.status === 503 && /"BUSY"/.test(text);
    const code = /"code":"([A-Z_]+)"/.exec(text)?.[1];
    throw Object.assign(new Error(`HTTP_${res.status}`), { status: res.status, busy, code });
  }
  return (text ? JSON.parse(text) : null) as T;
}

/** Why an API call failed, in words a person can act on (UX-11): busy (rate limited, or BRNR's
 * own 503 BUSY), or unreachable. */
export function apiErrorKind(e: unknown): "busy" | "offline" {
  const status = (e as { status?: number } | null)?.status;
  return status === 429 || (e as { busy?: boolean } | null)?.busy === true ? "busy" : "offline";
}

// BRNR's fallback for brnr-api.ashwinsathian.com, for when the machine behind the tunnel cannot
// be reached. The web app and the brand site are static Workers that don't depend on it.
//
// Every request goes to the origin as it came, and the origin's answer comes back unchanged.
// The Worker answers in the origin's place only when there is no origin to answer:
//
//   - the fetch throws or times out (GET and HEAD only, see ORIGIN_TIMEOUT_MS), or
//   - Cloudflare answers 520 to 530 (530 with error 1033 is "the tunnel has no connection"), or
//   - a 502, 503 or 504 arrives without a Content-Security-Policy header. The API (helmet) puts
//     one on every response, so a 5xx without it came from cloudflared or Cloudflare, not BRNR.
//
// Then the API and its WebSocket get a JSON 503 with `code: "SERVER_DOWN"`, which the apps read.
// A browser fetch() that needs a CORS preflight sees only a network error, because the preflight
// itself gets the 503. /__brnr/status asks the origin directly.
//
// Request bodies are never read and a request is never sent twice, so a POST is not replayed.
//
// Daily limit: the free Workers plan allows 100,000 requests a day per account, shared with
// Booklet's fallback Worker on the same account. Both report to Booklet's RequestCounter
// Durable Object. BRNR keeps reporting its count (Booklet reads it) but never refuses traffic
// for it: a refusal is still a Worker request, so it would save no quota and only take BRNR
// down (audit SEC-4). Past the plan limit the route's "fail open" mode sends requests straight
// to the origin (owner setting in the dashboard).

const RETRY_AFTER_SECONDS = 30;
const ORIGIN_TIMEOUT_MS = 20_000;
const STATUS_TIMEOUT_MS = 4_000;
const DAILY_LIMIT = 100_000;
const CUTOFF = 0.95;
// ponytail: an isolate reports its requests ten at a time, so the count runs a little behind
// (an evicted isolate loses up to nine). The 5% under the limit is the margin.
const BATCH = 10;

// The app's one origin (brnr. became the brand site in docs/plans/brand-site).
const WEB_ORIGIN = "https://chat.brnr.ashwinsathian.com";
const STATUS_PATH = "/__brnr/status";

// ── Copy (docs/voice.md) ─────────────────────────────────────────────────────

export const COPY = {
  apiDown: "BRNR’s server isn’t reachable right now. The app keeps trying on its own.",
};

// ── Responses ────────────────────────────────────────────────────────────────

const BASE_HEADERS = {
  "cache-control": "no-store",
  "x-robots-tag": "noindex",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "x-brnr-fallback": "1",
};

/** CORS for the web app, which reads the API's fallback answers and status from another origin. */
function cors(request) {
  const origin = request.headers.get("origin");
  return origin === WEB_ORIGIN ? { "access-control-allow-origin": origin, vary: "Origin" } : {};
}

function answer(request, { retryAfter }) {
  const headers = { ...BASE_HEADERS, ...cors(request), "retry-after": String(retryAfter) };
  const head = request.method === "HEAD";
  // The shape of brnr-api's own errors (NestJS), plus a code the apps act on.
  const body = {
    statusCode: 503,
    error: "Service Unavailable",
    code: "SERVER_DOWN",
    message: COPY.apiDown,
    retryAfterSec: retryAfter,
  };
  return new Response(head ? null : JSON.stringify(body), {
    status: 503,
    headers: { ...headers, "content-type": "application/json; charset=utf-8" },
  });
}

/** True when this response was not written by BRNR: the origin was not there to write one. */
export function originIsDown(response) {
  if (response.status >= 520 && response.status <= 530) return true;
  if (response.status === 502 || response.status === 503 || response.status === 504)
    return !response.headers.has("content-security-policy");
  return false;
}

// ── Daily limit (shared with Booklet's fallback Worker) ──────────────────────

/** The day's count after `n` more requests. Same rule as Booklet's RequestCounter. */
export function tally(stored, day, n, limit = DAILY_LIMIT) {
  const total = (stored?.day === day ? stored.total : 0) + n;
  return { day, total, over: total >= limit * CUTOFF };
}

// What this isolate knows: requests not yet reported, and whether the day is over.
const seen = { day: "", pending: 0, over: false, synced: false };

/** Counts this request, reports a batch when due, and says whether the day is over. */
function count(env, ctx, now) {
  const day = new Date(now).toISOString().slice(0, 10);
  if (seen.day !== day) Object.assign(seen, { day, pending: 0, over: false, synced: false });
  seen.pending++;
  if (env.COUNTER && (!seen.synced || seen.pending >= BATCH)) {
    const n = seen.pending;
    seen.pending = 0;
    seen.synced = true;
    const report = env.COUNTER.get(env.COUNTER.idFromName("requests"))
      .fetch("https://counter/", { method: "POST", body: JSON.stringify({ day, n }) })
      .then((res) => res.json())
      .then((state) => {
        if (state.day === seen.day) seen.over = state.over;
      })
      // A count that cannot be kept must not take BRNR down.
      .catch(() => {});
    ctx.waitUntil(report);
  }
  return seen.over;
}


// ── Status ───────────────────────────────────────────────────────────────────

/** Asks the origin directly whether BRNR is answering; the apps read it. */
async function status(request, url, env, now) {
  const headers = { ...BASE_HEADERS, ...cors(request), "content-type": "application/json; charset=utf-8" };
  const probe = new URL("/v1/health", env.ORIGIN ?? url.origin);
  let reason = "server-down";
  try {
    const r = await fetch(probe, { signal: AbortSignal.timeout(STATUS_TIMEOUT_MS), redirect: "manual" });
    // A 5xx that carries BRNR's CSP is BRNR answering that it is unwell (e.g. Redis is down).
    if (!originIsDown(r)) reason = r.status < 500 ? null : "degraded";
  } catch {
    // Keep "server-down".
  }
  const up = reason === null;
  return new Response(JSON.stringify({ up, ...(up ? {} : { reason }), checkedAt: new Date(now).toISOString() }), { headers });
}

// ── Worker ───────────────────────────────────────────────────────────────────

const worker = {
  async fetch(request, env, ctx) {
    // If this Worker itself fails, the request goes to the origin as if the Worker were not
    // there: a broken fallback must never be what takes BRNR down.
    ctx.passThroughOnException();
    const now = Date.now();
    const url = new URL(request.url);
    count(env, ctx, now);

    if (request.method === "OPTIONS" && url.pathname === STATUS_PATH) {
      return new Response(null, { status: 204, headers: { ...cors(request), "access-control-allow-methods": "GET", "access-control-max-age": "86400" } });
    }
    if (url.pathname === STATUS_PATH) return status(request, url, env, now);

    // Plain HTTP goes to HTTPS, as the zone's "Always Use HTTPS" would.
    if (url.protocol === "http:" && !env.ORIGIN) {
      url.protocol = "https:";
      return Response.redirect(url.href, 301);
    }
    // ORIGIN is set only on the preview copy, to point it at a host that is down.
    const target = env.ORIGIN ? new Request(new URL(url.pathname + url.search, env.ORIGIN), request) : request;
    // Only idempotent, non-WebSocket requests get a timeout: aborting a POST could leave it
    // half-applied, and a WebSocket must stay open.
    const timed =
      (request.method === "GET" || request.method === "HEAD") && request.headers.get("upgrade")?.toLowerCase() !== "websocket";
    let response;
    try {
      response = await fetch(target, timed ? { signal: AbortSignal.timeout(ORIGIN_TIMEOUT_MS) } : undefined);
    } catch {
      return answer(request, { retryAfter: RETRY_AFTER_SECONDS });
    }
    return originIsDown(response) ? answer(request, { retryAfter: RETRY_AFTER_SECONDS }) : response;
  },
};

export default worker;

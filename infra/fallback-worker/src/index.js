// BRNR's fallback, for when the machine behind the tunnel cannot be reached.
//
// Every request goes to the origin as it came, and the origin's answer comes back unchanged.
// The Worker answers in the origin's place only when there is no origin to answer:
//
//   - the fetch throws or times out (GET and HEAD only, see ORIGIN_TIMEOUT_MS), or
//   - Cloudflare answers 520 to 530 (530 with error 1033 is "the tunnel has no connection"), or
//   - a 502, 503 or 504 arrives without a Content-Security-Policy header. Both BRNR origins
//     (`serve` for the web, helmet for the API) put one on every response, so a 5xx without it
//     came from cloudflared or Cloudflare, not from BRNR.
//
// Then a browser gets a page that checks /__brnr/status and lets the person back in as soon as
// BRNR answers again; the API and its WebSocket get a JSON 503 with `code: "SERVER_DOWN"`, which
// the mobile app reads. A browser fetch() that needs a CORS preflight sees only a network error,
// because the preflight itself gets the 503.
//
// Request bodies are never read and a request is never sent twice, so a POST is not replayed.
//
// Daily limit: the free Workers plan allows 100,000 requests a day per account, shared with
// Booklet's fallback Worker on the same account. Both report to Booklet's RequestCounter
// Durable Object, and from 95% of the limit to midnight UTC this Worker answers every request
// itself and sends nothing to the origin.

const RETRY_AFTER_SECONDS = 30;
const ORIGIN_TIMEOUT_MS = 20_000;
const STATUS_TIMEOUT_MS = 4_000;
const DAILY_LIMIT = 100_000;
const CUTOFF = 0.95;
// ponytail: an isolate reports its requests ten at a time, so the count runs a little behind
// (an evicted isolate loses up to nine). The 5% under the limit is the margin.
const BATCH = 10;

const WEB_HOST = "brnr.ashwinsathian.com";
const API_HOST = "brnr-api.ashwinsathian.com";
const WEB_ORIGIN = `https://${WEB_HOST}`;
const STATUS_PATH = "/__brnr/status";

// ── Copy (docs/voice.md) ─────────────────────────────────────────────────────

export const COPY = {
  downTitle: "The fire’s out for a moment.",
  downLede:
    "BRNR runs on a single machine, and right now it isn’t answering. That’s on our side, not your connection.",
  downNote:
    "Messages that were already sent are still on the server, encrypted, and expire on their usual timer. This page lets you back in the moment BRNR answers.",
  limitTitle: "BRNR has burned through today’s allowance.",
  limitLede:
    "BRNR runs on a free hosting plan with a daily request limit, and today’s is spent. It opens again at midnight UTC.",
  limitNote: "Messages that were already sent are still on the server, encrypted, and expire on their usual timer.",
  checkNow: "Check now",
  noscript: "This page reloads itself every minute.",
  apiDown: "BRNR’s server isn’t reachable right now. The app keeps trying on its own.",
  apiLimit: "BRNR has used today’s request allowance. It opens again at midnight UTC.",
};

// The page's own script: polls the status endpoint with backoff and reloads when BRNR is up.
const PAGE_SCRIPT = `(() => {
  const line = document.getElementById("status");
  const button = document.getElementById("check");
  const reopens = Number(document.body.dataset.reopens || 0);
  let wait = 15, timer = 0, tries = 0;
  const say = (t) => { line.textContent = t; };
  const until = (ms) => { const m = Math.max(1, Math.round(ms / 60000)); return m < 60 ? m + " min" : Math.floor(m / 60) + " h " + (m % 60) + " min"; };
  async function check() {
    clearTimeout(timer);
    tries++;
    say("Checking\\u2026");
    button.disabled = true;
    try {
      const r = await fetch(${JSON.stringify(STATUS_PATH)}, { cache: "no-store" });
      const s = await r.json();
      if (s.up) { say("It\\u2019s back. Taking you in\\u2026"); location.reload(); return; }
    } catch (e) {}
    button.disabled = false;
    if (reopens) { say("Opens again in about " + until(reopens - Date.now()) + "."); timer = setTimeout(check, 300000); return; }
    say((tries > 1 ? "Still out. " : "") + "Checking again in " + wait + " s.");
    let left = wait;
    const tick = () => { left--; if (left <= 0) { check(); return; } say((tries > 1 ? "Still out. " : "") + "Checking again in " + left + " s."); timer = setTimeout(tick, 1000); };
    timer = setTimeout(tick, 1000);
    wait = Math.min(wait * 2, 120);
  }
  button.addEventListener("click", () => { wait = 15; check(); });
  window.addEventListener("online", () => { wait = 15; check(); });
  check();
})();`;

let scriptHash = null;
async function pageScriptHash() {
  if (scriptHash === null) {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(PAGE_SCRIPT));
    scriptHash = `'sha256-${btoa(String.fromCharCode(...new Uint8Array(digest)))}'`;
  }
  return scriptHash;
}

const escapeHtml = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

export function renderPage({ title, lede, note, reopensAt = 0 }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex">
<meta name="theme-color" content="#0D0B0A">
<noscript><meta http-equiv="refresh" content="60"></noscript>
<title>BRNR · ${escapeHtml(title)}</title>
<style>
:root{--bg:#0D0B0A;--fg:#F5EDE8;--muted:#9C847A;--ember:#FF5C3A;--panel:#171311;color-scheme:dark}
*{box-sizing:border-box;margin:0}
html,body{min-height:100%;background:var(--bg);color:var(--fg)}
body{display:flex;align-items:center;justify-content:center;min-height:100dvh;padding:calc(32px + env(safe-area-inset-top)) 24px calc(32px + env(safe-area-inset-bottom));font-family:"Plus Jakarta Sans",system-ui,-apple-system,"Segoe UI",sans-serif;line-height:1.55}
main{max-width:30rem;text-align:center}
.ember{position:relative;width:96px;height:96px;margin:0 auto 28px}
.ember span{position:absolute;inset:0;border-radius:50%;background:radial-gradient(circle at 50% 60%,rgba(255,92,58,.95),rgba(255,92,58,.25) 45%,transparent 70%);filter:blur(2px);animation:glow 3.2s ease-in-out infinite}
.ember span:nth-child(2){inset:22px;background:radial-gradient(circle,#FFB199,rgba(255,92,58,.6) 60%,transparent 75%);animation-delay:-1.1s}
.ember b{position:absolute;left:50%;bottom:58%;width:4px;height:4px;border-radius:50%;background:var(--ember);opacity:0;animation:spark 3.6s ease-out infinite}
.ember b:nth-of-type(2){margin-left:-14px;animation-delay:-1.4s}
.ember b:nth-of-type(3){margin-left:12px;animation-delay:-2.5s}
@keyframes glow{0%,100%{opacity:.55;transform:scale(.94)}50%{opacity:1;transform:scale(1.04)}}
@keyframes spark{0%{opacity:0;transform:translateY(0)}15%{opacity:1}100%{opacity:0;transform:translateY(-46px)}}
@media (prefers-reduced-motion:reduce){.ember span,.ember b{animation:none}.ember b{display:none}}
.brand{font-weight:900;font-size:15px;letter-spacing:.32em;color:var(--ember);margin-bottom:18px}
h1{font-size:clamp(26px,6vw,34px);font-weight:800;letter-spacing:-.02em;line-height:1.15;margin-bottom:14px}
p{color:var(--muted);font-size:16px}
.lede{color:var(--fg);opacity:.86;margin-bottom:22px}
.status{display:inline-block;margin:6px 0 24px;padding:8px 14px;border-radius:999px;background:var(--panel);border:1px solid #2A221F;font-size:14px;color:var(--fg);min-height:38px}
button{display:block;margin:0 auto 28px;padding:14px 28px;min-height:48px;border:0;border-radius:14px;background:var(--ember);color:#fff;font:700 15px/1 "Plus Jakarta Sans",system-ui,sans-serif;cursor:pointer}
button:disabled{opacity:.5;cursor:default}
button:focus-visible{outline:3px solid #FFB199;outline-offset:3px}
.note{font-size:14px}
</style>
</head>
<body data-reopens="${reopensAt}">
<main>
<div class="ember" aria-hidden="true"><span></span><span></span><b></b><b></b><b></b></div>
<div class="brand">BRNR</div>
<h1>${escapeHtml(title)}</h1>
<p class="lede">${escapeHtml(lede)}</p>
<p class="status" id="status" role="status" aria-live="polite"></p>
<button id="check" type="button">${escapeHtml(COPY.checkNow)}</button>
<noscript><p class="note">${escapeHtml(COPY.noscript)}</p></noscript>
<p class="note">${escapeHtml(note)}</p>
</main>
<script>${PAGE_SCRIPT}</script>
</body>
</html>
`;
}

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
  return request.headers.get("origin") === WEB_ORIGIN
    ? { "access-control-allow-origin": WEB_ORIGIN, vary: "Origin" }
    : {};
}

/** True for a top-level page load in a browser. */
const wantsPage = (request, url) =>
  url.hostname !== API_HOST &&
  (request.method === "GET" || request.method === "HEAD") &&
  (request.headers.get("accept") ?? "").includes("text/html");

async function answer(request, url, { reason, retryAfter, reopensAt = 0 }) {
  const headers = { ...BASE_HEADERS, ...cors(request), "retry-after": String(retryAfter) };
  const head = request.method === "HEAD";
  if (wantsPage(request, url)) {
    const page =
      reason === "daily-limit"
        ? renderPage({ title: COPY.limitTitle, lede: COPY.limitLede, note: COPY.limitNote, reopensAt })
        : renderPage({ title: COPY.downTitle, lede: COPY.downLede, note: COPY.downNote });
    const csp = `default-src 'none'; script-src ${await pageScriptHash()}; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;
    return new Response(head ? null : page, {
      status: 503,
      headers: { ...headers, "content-type": "text/html; charset=utf-8", "content-security-policy": csp },
    });
  }
  // The shape of brnr-api's own errors (NestJS), plus a code the apps act on.
  const body = {
    statusCode: 503,
    error: "Service Unavailable",
    code: reason === "daily-limit" ? "DAILY_LIMIT" : "SERVER_DOWN",
    message: reason === "daily-limit" ? COPY.apiLimit : COPY.apiDown,
    retryAfterSec: retryAfter,
    ...(reopensAt ? { reopensAt: new Date(reopensAt).toISOString() } : {}),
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

const nextMidnightUtc = (now) => (Math.floor(now / 86_400_000) + 1) * 86_400_000;

// ── Status ───────────────────────────────────────────────────────────────────

/** Asks the origin directly whether BRNR is answering; used by the down page and the apps. */
async function status(request, url, env, closed, now) {
  const headers = { ...BASE_HEADERS, ...cors(request), "content-type": "application/json; charset=utf-8" };
  if (closed) {
    return new Response(JSON.stringify({ up: false, reason: "daily-limit", reopensAt: new Date(nextMidnightUtc(now)).toISOString() }), { headers });
  }
  const probePath = url.hostname === API_HOST ? "/v1/health" : "/";
  const probe = new URL(probePath, env.ORIGIN ?? url.origin);
  let reason = "server-down";
  try {
    const r = await fetch(probe, { method: url.hostname === API_HOST ? "GET" : "HEAD", signal: AbortSignal.timeout(STATUS_TIMEOUT_MS), redirect: "manual" });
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
    const closed = count(env, ctx, now);

    if (request.method === "OPTIONS" && url.pathname === STATUS_PATH) {
      return new Response(null, { status: 204, headers: { ...cors(request), "access-control-allow-methods": "GET", "access-control-max-age": "86400" } });
    }
    if (url.pathname === STATUS_PATH) return status(request, url, env, closed, now);

    if (closed) {
      const reopensAt = nextMidnightUtc(now);
      return answer(request, url, { reason: "daily-limit", retryAfter: Math.ceil((reopensAt - now) / 1000), reopensAt });
    }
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
      return answer(request, url, { reason: "server-down", retryAfter: RETRY_AFTER_SECONDS });
    }
    return originIsDown(response) ? answer(request, url, { reason: "server-down", retryAfter: RETRY_AFTER_SECONDS }) : response;
  },
};

export default worker;

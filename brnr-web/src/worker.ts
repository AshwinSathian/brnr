/**
 * brnr-web's script (docs/plans/cf-backend, the Worker-to-Worker decision). wrangler.jsonc's
 * `run_worker_first` sends it only /v1/*, /__brnr/status and /assets/*; other static files never
 * reach it.
 *
 * /v1/* and /__brnr/status go, unchanged and with their CF-Connecting-IP, to brnr-worker over the
 * service binding, so the app calls its own origin. The report admin API is refused here: it is
 * served on brnr-api. only (scripts/review-reports.mjs).
 *
 * /assets/* goes to the asset layer. A file that isn't there would otherwise get the single-page
 * fallback, index.html with a 200 and the year-long immutable Cache-Control that _headers gives
 * /assets/*, so a stale page asking for an old chunk would cache HTML as that chunk for a year.
 * Such a miss becomes a 404 that nothing stores; a real file passes through as the asset layer
 * served it, its _headers rules included.
 *
 * Anything else gets 404.
 */
interface Fetcher {
  fetch(request: Request): Promise<Response>;
}
interface Env {
  API: Fetcher;
  ASSETS: Fetcher;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname.startsWith("/assets/")) {
      const res = await env.ASSETS.fetch(request);
      // 304 answers a browser's If-None-Match for a file it already holds.
      if (res.status === 304 || (res.ok && !(res.headers.get("content-type") ?? "").startsWith("text/html")))
        return res;
      return new Response(null, { status: 404, headers: { "cache-control": "no-store" } });
    }
    if ((!pathname.startsWith("/v1/") && pathname !== "/__brnr/status") || pathname.startsWith("/v1/admin"))
      return new Response(null, { status: 404 });
    return env.API.fetch(request);
  },
};

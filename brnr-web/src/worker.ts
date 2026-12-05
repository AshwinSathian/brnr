/**
 * brnr-web's script (docs/plans/cf-backend, the Worker-to-Worker decision). wrangler.jsonc's
 * `run_worker_first` sends it only /v1/* and /__brnr/status; static assets never reach it. It hands
 * each request, unchanged and with its CF-Connecting-IP, to brnr-worker over the service binding,
 * so the app calls its own origin. Anything else gets 404, including the report admin API, which
 * is served on brnr-api. only (scripts/review-reports.mjs).
 */
interface Env {
  API: { fetch(request: Request): Promise<Response> };
}

export default {
  fetch(request: Request, env: Env): Promise<Response> | Response {
    const { pathname } = new URL(request.url);
    if ((!pathname.startsWith("/v1/") && pathname !== "/__brnr/status") || pathname.startsWith("/v1/admin"))
      return new Response(null, { status: 404 });
    return env.API.fetch(request);
  },
};

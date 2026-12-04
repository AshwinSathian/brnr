# Fallback Worker

BRNR runs on one machine behind a Cloudflare Tunnel. When that machine or its tunnel is down,
Cloudflare has nothing to forward to and shows its own error (530, error 1033). This Worker sits
on `brnr-api.ashwinsathian.com` and answers in BRNR's place when that happens:

- the API, its WebSocket and any `fetch()` caller get JSON in brnr-api's error shape with
  `code: "SERVER_DOWN"`; the web and mobile apps show their own "BRNR is down" state for it;
- `GET /__brnr/status` asks the origin directly and returns `{ up, reason?, checkedAt }`. CORS
  is allowed for the app's origins, `https://chat.brnr.ashwinsathian.com` and, until S4 of
  `docs/plans/brand-site`, `https://brnr.ashwinsathian.com`.

Until S3 of that plan it also sat on `brnr.ashwinsathian.com`, where a browser got a BRNR down
page (503) that polled `/__brnr/status` and reloaded when BRNR answered. The app and the brand
site are now static Workers that don't depend on this machine. The page code stays in
`src/index.js` until S4, because S3's rollback in MAINTENANCE.md puts the `brnr.` route back.

At every other time it passes the request to the origin and the response back, unchanged.
`src/index.js` says exactly when it steps in. Copy follows `docs/voice.md`.

## Shared daily limit

The free Workers plan allows 100,000 requests a day per account, and Booklet's fallback Worker
runs on the same account. Both report to Booklet's `RequestCounter` Durable Object (bound here
with `script_name: "booklet-fallback"`), so the count covers both sites. BRNR keeps reporting its
count but never refuses traffic for it (a refusal is still a Worker request, so it saves no quota).
Past the plan limit, set the route's failure mode to "fail open" so requests go straight to the
origin. Booklet's fallback must stay deployed
for this binding to work.

## Deploy

```bash
cd infra/fallback-worker
npx wrangler deploy --env=""
```

## Try it without touching the live site

```bash
npx wrangler dev --env preview --var ORIGIN:http://127.0.0.1:9     # local, against a dead origin
npx wrangler deploy --env preview --var ORIGIN:https://<a hostname that is down>
curl -i -H 'accept: text/html' https://brnr-fallback-preview.<your-subdomain>.workers.dev/
npx wrangler delete --env preview
```

## Test

```bash
node --test infra/fallback-worker/test/index.test.mjs
```

## Remove it

```bash
npx wrangler delete --env=""
```

The hostnames then go straight to the tunnel again.

## Limits

- If the Worker itself throws, the request goes to the origin as if the Worker were not there
  (`passThroughOnException`), so a broken fallback never takes BRNR down.
- Only GET and HEAD requests get a 20 s timeout. A POST is never aborted (it could be
  half-applied) and a WebSocket is never cut.
- Above the shared limit's last 5%, the routes fail closed (Cloudflare error 1027) until
  midnight UTC. Keep the routes on "fail closed".

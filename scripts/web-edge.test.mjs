// C18 (docs/plans/cf-backend/PLAN.md, S6): chat.brnr.'s Worker reaches brnr-worker over the
// service binding. Runs the real two-Worker stack (`scripts/e2e-stack.sh start`: brnr-web's build
// and script with brnr-worker behind its binding, production config but for the stack's origin)
// and talks only to the app's origin:
//   - /v1/health and /__brnr/status come from brnr-worker; a room socket upgrades, a hello is
//     answered, and the room's own close code (4404) comes back through the binding;
//   - CF-Connecting-IP arrives as sent: the per-IP limit keys on the exact value (an IPv6 /48
//     shares one limit, the next /48 doesn't). Local `wrangler dev` fills in 127.0.0.1 only when
//     a request has none, so each case sends its own;
//   - asset requests outside /assets/ never run the script: brnr-web's script answers 404 to any
//     path outside /v1/, /__brnr/status and /assets/, so a 200 with the file's bytes means the
//     asset layer served it;
//   - /assets/* runs the script: a real file comes back as built, with _headers' immutable
//     Cache-Control and its ETag (a revalidation gets 304); a missing one is a 404 with no-store,
//     never index.html;
//   - /v1/admin/* is refused at the app's origin (reports are reviewed through brnr-api. only);
//   - every page carries `connect-src 'self'` and nothing else in that directive.
// Usage: node --test scripts/web-edge.test.mjs
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { request } from "node:http";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { ChatEvents, client, openChat } from "../brnr-worker/test/harness.mjs";

const ROOT = resolve(import.meta.dirname, "..");
const STACK = join(ROOT, "scripts/e2e-stack.sh");
const DIST = join(ROOT, "brnr-web/dist-e2e");
const PORT = Number(process.env.E2E_PORT ?? 4175);
const BASE = `http://127.0.0.1:${PORT}`;
const ORIGIN = BASE;
const app = { base: BASE, wsBase: BASE.replace("http", "ws") };
const ref = (n) => (n.toString(36) + "A".repeat(43)).slice(0, 43);

before(() => execFileSync("bash", [STACK, "start"], { stdio: "inherit" }), { timeout: 300_000 });
after(() => execFileSync("bash", [STACK, "stop"], { stdio: "inherit" }));

/** A lookup of a code no chat has: it reaches a room, so it counts toward the IP's limit. */
const lookup = (ip) =>
  fetch(`${BASE}/v1/chats/availability`, {
    method: "POST",
    headers: { "content-type": "application/json", "cf-connecting-ip": ip },
    body: JSON.stringify({ code: "abcdefghjkmn" }),
  }).then((r) => r.status);

/** An upgrade's outcome as the HTTP layer sees it: 101, or the refusal's status. */
const upgrade = (path, origin, ip) =>
  new Promise((done, fail) => {
    const r = request({
      host: "127.0.0.1",
      port: PORT,
      path,
      headers: {
        connection: "Upgrade",
        upgrade: "websocket",
        "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
        "sec-websocket-version": "13",
        origin,
        "cf-connecting-ip": ip,
      },
    });
    r.on("upgrade", (res, socket) => {
      socket.destroy();
      done(res.statusCode);
    });
    r.on("response", (res) => {
      res.resume();
      done(res.statusCode);
    });
    r.on("error", fail);
    r.end();
  });

test("health and status come from brnr-worker through the app's origin", async () => {
  const health = await fetch(`${BASE}/v1/health`);
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { status: "ok" });
  const status = await (await fetch(`${BASE}/__brnr/status`)).json();
  assert.equal(status.up, true);
  assert.ok(!Number.isNaN(Date.parse(status.checkedAt)));
});

test("a room socket crosses the binding: create, upgrade, hello ack, and a 4404 close", async () => {
  const c = client(app, { ip: "198.51.100.61", origin: ORIGIN });
  // Create, then the creator's socket, hello and bundle publish, each answered by the room.
  const chat = await openChat(c);
  await chat.sock.close();

  const missing = c.socket(ref(1));
  assert.equal((await missing.next(ChatEvents.Error, 20_000)).data.code, "CHAT_NOT_FOUND");
  assert.equal((await missing.closed).code, 4404);
});

test("the room's Origin check still runs behind the binding", async () => {
  assert.equal(await upgrade(`/v1/rooms/${ref(2)}/ws`, ORIGIN, "198.51.100.62"), 101);
  assert.equal(await upgrade(`/v1/rooms/${ref(3)}/ws`, "https://brnr.ashwinsathian.com", "198.51.100.62"), 403);
});

test("CF-Connecting-IP arrives as sent: the limit keys on the exact address", async () => {
  const first = [];
  for (let i = 0; i < 10; i++) first.push(await lookup("2001:db8:c18::1"));
  assert.ok(!first.includes(429), `the first 10 were limited: ${first}`);
  assert.equal(await lookup("2001:db8:c18::1"), 429);
  assert.equal(await lookup("2001:db8:c18:ffff::2"), 429, "same /48, same limit");
  assert.notEqual(await lookup("2001:db8:c19::1"), 429, "the next /48 has its own");
  for (let i = 0; i < 10; i++) await lookup("203.0.113.18");
  assert.equal(await lookup("203.0.113.18"), 429);
  assert.notEqual(await lookup("203.0.113.19"), 429, "a neighbouring IPv4 address has its own");
});

test("every built file comes back as built; app routes never run the script", async () => {
  const files = readdirSync(DIST, { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile() && d.name !== "_headers")
    .map((d) => join(d.parentPath, d.name).slice(DIST.length));
  assert.ok(files.some((f) => f.startsWith("/assets/")));
  for (const path of files) {
    const r = await fetch(BASE + path);
    assert.equal(r.status, 200, path);
    assert.ok(Buffer.from(await r.arrayBuffer()).equals(readFileSync(join(DIST, path))), `${path}: not the built file`);
  }
  const index = readFileSync(join(DIST, "index.html"), "utf8");
  // App routes, paths next to run_worker_first's, and the Worker's test-only routes: all the
  // single-page fallback, never the script (404) or brnr-worker.
  for (const path of ["/", "/start", "/chat", "/c", "/v1", "/v1health", "/__brnr", "/__brnr/status/x", "/__test/room", "/no-such-page"]) {
    const r = await fetch(BASE + path, { headers: { accept: "text/html" } });
    assert.equal(r.status, 200, path);
    assert.equal(await r.text(), index, path);
  }
});

test("the report admin API is not served on the app's origin", async () => {
  const auth = { authorization: `Bearer ${"x".repeat(44)}` };
  for (const path of ["/v1/admin/reports", "/v1/admin/reports?after=", "/v1/admin/", "/v1/admin", "/v1/%61dmin/reports", "/v1//admin/reports", "/v1/x/../admin/reports"]) {
    for (const method of ["GET", "DELETE"]) {
      const r = await fetch(BASE + path, { method, headers: { ...auth, "cf-connecting-ip": "198.51.100.63" } });
      // brnr-worker answers a wrong token with 401; anything but 404 means its handler ran.
      assert.equal(r.status, 404, `${method} ${path}`);
    }
  }
});

/** A request sent with its path exactly as written (fetch would resolve dot segments first). */
const raw = (path, headers = {}) =>
  new Promise((done, fail) => {
    const r = request({ host: "127.0.0.1", port: PORT, path, method: "GET", headers: { "cf-connecting-ip": "198.51.100.64", ...headers } });
    r.on("response", (res) => {
      res.resume();
      done(res.statusCode);
    });
    r.on("error", fail);
    r.end();
  });

test("paths the asset layer rewrites never reach the admin API (S6 red team)", async () => {
  // The asset layer decodes %2e and %2f and resolves dot segments before run_worker_first, so
  // /v1/%2e%2e/favicon.svg is the favicon; none of these may come back as brnr-worker's 401.
  const auth = { authorization: `Bearer ${"x".repeat(44)}` };
  for (const path of [
    "/v1/%2e%2e/v1/admin/reports",
    "/v1/x/../admin/reports",
    "/v1/./admin/reports",
    "/v1/%61dmin%2freports",
    "/v1%2fadmin/reports",
    "/v1/admin%00/reports",
    "/v1/admin/reports;x",
    "/V1/admin/reports",
  ]) {
    assert.notEqual(await raw(path, auth), 401, path);
  }
});

test("a missing /assets/ file is a 404 nothing caches; a real one keeps its headers", async () => {
  const real = readdirSync(join(DIST, "assets")).find((f) => f.endsWith(".js"));
  const ok = await fetch(`${BASE}/assets/${real}`);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("cache-control"), "public, max-age=31536000, immutable");
  assert.match(ok.headers.get("content-type") ?? "", /javascript/);
  const etag = ok.headers.get("etag");
  assert.ok(etag, "no ETag");
  await ok.arrayBuffer();
  assert.equal((await fetch(`${BASE}/assets/${real}`, { headers: { "if-none-match": etag } })).status, 304);
  for (const path of ["/assets/gone-0000.js", "/assets/gone.css", "/assets/", "/assets/x/y.woff2"]) {
    for (const accept of ["*/*", "text/html"]) {
      const r = await fetch(BASE + path, { headers: { accept } });
      assert.equal(r.status, 404, `${path} (${accept})`);
      assert.equal(r.headers.get("cache-control"), "no-store", path);
      assert.equal(await r.text(), "", path);
    }
  }
});

test("pages allow connections to their own origin only", async () => {
  for (const path of ["/", "/start", "/index.html"]) {
    const csp = (await fetch(BASE + path)).headers.get("content-security-policy") ?? "";
    assert.deepEqual(csp.split(/;\s*/).filter((d) => d.startsWith("connect-src")), ["connect-src 'self'"], path);
  }
});

test("brnr-web's config runs its script for /v1/*, /__brnr/status and /assets/* only", () => {
  const cfg = JSON.parse(readFileSync(join(ROOT, "brnr-web/wrangler.jsonc"), "utf8").replace(/^\s*\/\/.*$/gm, "").replace(/,(\s*[}\]])/g, "$1"));
  assert.deepEqual(cfg.assets.run_worker_first, ["/v1/*", "/__brnr/status", "/assets/*"]);
  assert.equal(cfg.assets.binding, "ASSETS");
  assert.deepEqual(cfg.services, [{ binding: "API", service: "brnr-worker" }]);
});

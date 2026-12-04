// Runs under node --test: the Worker uses only web-standard APIs that Node also has.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import worker, { COPY, originIsDown, tally } from "../src/index.js";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const ctx = () => ({ waitUntil() {}, passThroughOnException() {} });
const csp = { "content-security-policy": "default-src 'self'" };
const html = { accept: "text/html,application/xhtml+xml" };
let seq = 0;
// A fresh Worker module per test would be cleaner; distinct days keep the shared isolate count apart.
const env = (over = false) => ({
  COUNTER: {
    idFromName: () => "id",
    get: () => ({ fetch: async () => Response.json({ day: new Date().toISOString().slice(0, 10), total: 1, over }) }),
  },
  _id: ++seq,
});

function origin(respond) {
  const calls = [];
  globalThis.fetch = async (input, init) => {
    calls.push({ input, init });
    return respond(input, init);
  };
  return calls;
}

test("passes the origin's answer through untouched", async () => {
  const ok = new Response("hi", { status: 200 });
  origin(() => ok);
  const res = await worker.fetch(new Request("https://brnr-api.ashwinsathian.com/"), env(), ctx());
  assert.equal(res, ok);
});

test("an origin 5xx that carries BRNR's CSP is BRNR's own answer and passes through", async () => {
  origin(() => new Response("degraded", { status: 503, headers: csp }));
  const res = await worker.fetch(new Request("https://brnr-api.ashwinsathian.com/v1/health"), env(), ctx());
  assert.equal(await res.text(), "degraded");
});

test("decides 'down' only for Cloudflare's answers", () => {
  assert.equal(originIsDown(new Response(null, { status: 530 })), true);
  assert.equal(originIsDown(new Response(null, { status: 522 })), true);
  assert.equal(originIsDown(new Response(null, { status: 502 })), true);
  assert.equal(originIsDown(new Response(null, { status: 502, headers: csp })), false);
  assert.equal(originIsDown(new Response(null, { status: 500 })), false);
  assert.equal(originIsDown(new Response(null, { status: 404 })), false);
});

test("the API, fetch() callers and the WebSocket get a JSON 503 the apps recognise", async () => {
  origin(() => {
    throw new TypeError("network");
  });
  for (const req of [
    new Request("https://brnr-api.ashwinsathian.com/v1/health"),
    new Request("https://brnr-api.ashwinsathian.com/v1/auth/burner", { method: "POST", body: "{}" }),
    new Request("https://brnr-api.ashwinsathian.com/socket.io/?EIO=4&transport=websocket", { headers: { upgrade: "websocket" } }),
    // A browser load gets JSON too: there is no down page any more.
    new Request("https://brnr-api.ashwinsathian.com/", { headers: html }),
  ]) {
    const res = await worker.fetch(req, env(), ctx());
    assert.equal(res.status, 503);
    const json = await res.json();
    assert.equal(json.code, "SERVER_DOWN");
    assert.equal(json.statusCode, 503);
    assert.equal(json.message, COPY.apiDown);
  }
});

test("only GET/HEAD without upgrade get a timeout; a POST or WebSocket is never aborted", async () => {
  const calls = origin(() => new Response("ok"));
  await worker.fetch(new Request("https://brnr-api.ashwinsathian.com/"), env(), ctx());
  await worker.fetch(new Request("https://brnr-api.ashwinsathian.com/x", { method: "POST", body: "x" }), env(), ctx());
  await worker.fetch(new Request("https://brnr-api.ashwinsathian.com/socket.io/", { headers: { upgrade: "websocket" } }), env(), ctx());
  assert.ok(calls[0].init?.signal);
  assert.equal(calls[1].init, undefined);
  assert.equal(calls[2].init, undefined);
});

test("CORS is given to the web app's origin only; brnr. is the brand site now", async () => {
  origin(() => new Response(null, { status: 530 }));
  const from = (o) =>
    worker.fetch(new Request("https://brnr-api.ashwinsathian.com/v1/health", { headers: { origin: o } }), env(), ctx());
  assert.equal((await from("https://brnr.ashwinsathian.com")).headers.get("access-control-allow-origin"), null);
  assert.equal((await from("https://chat.brnr.ashwinsathian.com")).headers.get("access-control-allow-origin"), "https://chat.brnr.ashwinsathian.com");
  assert.equal((await from("https://evil.example")).headers.get("access-control-allow-origin"), null);
});

test("/__brnr/status probes the origin and reports up or down", async () => {
  const calls = origin(() => new Response("{}", { status: 200, headers: csp }));
  let res = await worker.fetch(new Request("https://brnr-api.ashwinsathian.com/__brnr/status"), env(), ctx());
  assert.equal((await res.json()).up, true);
  assert.equal(new URL(calls[0].input).pathname, "/v1/health");
  origin(() => new Response(null, { status: 530 }));
  res = await worker.fetch(new Request("https://brnr-api.ashwinsathian.com/__brnr/status"), env(), ctx());
  assert.deepEqual({ ...(await res.json()), checkedAt: undefined }, { up: false, reason: "server-down", checkedAt: undefined });
});

test("the counter rule matches Booklet's", () => {
  assert.deepEqual(tally({ day: "d", total: 94_998 }, "d", 2), { day: "d", total: 95_000, over: true });
  assert.deepEqual(tally({ day: "old", total: 99_999 }, "d", 1), { day: "d", total: 1, over: false });
});

test("/__brnr/status says 'degraded' when BRNR answers with its own 5xx", async () => {
  origin(() => new Response('{"status":"degraded"}', { status: 503, headers: csp }));
  const res = await worker.fetch(new Request("https://brnr-api.ashwinsathian.com/__brnr/status"), env(), ctx());
  const body = await res.json();
  assert.equal(body.up, false);
  assert.equal(body.reason, "degraded");
});

test("over the shared daily limit, traffic still reaches the origin", async () => {
  const ok = new Response("hi", { status: 200 });
  const calls = origin(() => ok);
  const e = env(true);
  for (let i = 0; i < 12; i++) await worker.fetch(new Request("https://brnr-api.ashwinsathian.com/"), e, ctx());
  await new Promise((r) => setTimeout(r, 0));
  const res = await worker.fetch(new Request("https://brnr-api.ashwinsathian.com/"), e, ctx());
  assert.equal(res, ok);
  assert.equal(calls.length, 13);
});

test("plain HTTP is redirected to HTTPS", async () => {
  origin(() => new Response("x"));
  const res = await worker.fetch(new Request("http://brnr-api.ashwinsathian.com/a?b=1"), env(false), ctx());
  assert.equal(res.status, 301);
});


test("no daily-limit page or API copy is left: the Worker never refuses for the limit (SEC-4)", () => {
  assert.equal(Object.keys(COPY).some((k) => /limit/i.test(k)), false);
});

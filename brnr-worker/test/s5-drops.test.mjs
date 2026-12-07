// Drops (docs/plans/drops/PLAN.md) against `wrangler dev --local`: request links, one-time
// notes, contact links with knocks bound to a real chat, empty VAPID pushes, expiry, the day's
// cap, and what reaches storage. The server never opens a sealed item, so the sealed bodies here
// are opaque base64url; the crypto is tested in brnr-web/src/lib/drops.test.ts and brnr-mcp.
import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes, verify } from "node:crypto";
import { createServer } from "node:http";
import { after, before, describe, test } from "node:test";
import { client, createChat, newDevice, openChat, search, sha256Hex, startWorker } from "./harness.mjs";

const b64u = (b) => Buffer.from(b).toString("base64url");
const newId = () => b64u(randomBytes(16));
const newSecret = () => b64u(randomBytes(32));
const sealed = (n = 200) => b64u(randomBytes(n));

// A VAPID pair for the test Worker; pushes go to a local server allowed by TEST_PUSH_PREFIX.
const vapid = generateKeyPairSync("ec", { namedCurve: "P-256" });
const vjwk = vapid.privateKey.export({ format: "jwk" });
const VAPID_PUBLIC = b64u(Buffer.concat([Buffer.from([4]), Buffer.from(vjwk.x, "base64url"), Buffer.from(vjwk.y, "base64url")]));

const pushes = [];
let pushStatus = 201;
const pushServer = createServer((req, res) => {
  pushes.push({ path: req.url, headers: req.headers });
  req.resume();
  req.on("end", () => res.writeHead(pushStatus).end());
});

let worker;
let capped;
let pushBase;

before(async () => {
  await new Promise((r) => pushServer.listen(0, "127.0.0.1", r));
  pushBase = `http://127.0.0.1:${pushServer.address().port}/`;
  [worker, capped] = await Promise.all([
    startWorker({
      vars: { VAPID_PUBLIC_KEY: VAPID_PUBLIC, VAPID_PRIVATE_KEY: vjwk.d, VAPID_SUBJECT: "mailto:test@example.com", TEST_PUSH_PREFIX: pushBase, DAILY_DROP_CAP: "1000" },
    }),
    startWorker({ vars: { DAILY_DROP_CAP: "2", TEST_LIMITS: "on" } }),
  ]);
});

after(async () => {
  pushServer.close();
  for (const w of [worker, capped]) {
    await w?.stop();
    w?.cleanup();
  }
});

const c = (w = worker, ip) => client(w, ip ? { ip } : {});

async function dropHook(dropId, op, data = {}) {
  const r = await fetch(`${worker.base}/__test/drop`, {
    method: "POST",
    headers: { "content-type": "application/json", "cf-connecting-ip": "198.51.100.250" },
    body: JSON.stringify({ dropId, op, ...data }),
  });
  if (!r.ok) throw new Error(`drop hook ${op}: ${r.status} ${await r.text()}`);
  return r.json();
}

async function newDrop(kind, extra = {}, w = worker, ip) {
  const dropId = newId();
  const ownerSecret = newSecret();
  const r = await c(w, ip).post("/v1/drops", { kind, dropId, ownerSecretHash: sha256Hex(ownerSecret), ...extra });
  return { dropId, ownerSecret, status: r.status, body: r.body };
}

describe("request links", () => {
  test("take one answer, once, and only with the owner secret", async () => {
    const { dropId, ownerSecret, status } = await newDrop("request", { ttl: "1h" });
    assert.equal(status, 201);
    assert.deepEqual((await c().post("/v1/drops/status", { dropId })).body.state, "open");
    const answer = sealed();
    assert.equal((await c().post("/v1/drops/put", { dropId, sealed: answer })).status, 201);
    assert.equal((await c().post("/v1/drops/status", { dropId })).body.state, "filled");
    assert.equal((await c().post("/v1/drops/put", { dropId, sealed: sealed() })).status, 409);
    assert.equal((await c().post("/v1/drops/take", { dropId, ownerSecret: newSecret() })).status, 403);
    const took = await c().post("/v1/drops/take", { dropId, ownerSecret });
    assert.equal(took.status, 200);
    assert.equal(took.body.state, "done");
    assert.deepEqual(took.body.items.map((i) => i.sealed), [answer]);
    const again = await c().post("/v1/drops/take", { dropId, ownerSecret });
    assert.deepEqual(again.body.items, []);
    assert.equal((await c().post("/v1/drops/put", { dropId, sealed: sealed() })).status, 409);
  });

  test("expire at their timer, and the alarm deletes them", async () => {
    const { dropId } = await newDrop("request", { ttl: "10m" });
    assert.equal((await dropHook(dropId, "state")).exists, true);
    await dropHook(dropId, "clock", { offsetMs: 11 * 60_000 });
    assert.equal((await c().post("/v1/drops/status", { dropId })).status, 410);
    assert.equal((await c().post("/v1/drops/put", { dropId, sealed: sealed() })).status, 410);
    assert.equal((await dropHook(dropId, "state")).exists, false);
  });

  test("refuse a missing drop the same as a wrong secret", async () => {
    const r = await c().post("/v1/drops/take", { dropId: newId(), ownerSecret: newSecret() });
    assert.equal(r.status, 403);
  });
});

describe("notes", () => {
  test("read once, then gone", async () => {
    const note = sealed(500);
    const { dropId, status } = await newDrop("note", { ttl: "24h", note });
    assert.equal(status, 201);
    const first = await c().post("/v1/drops/read", { dropId });
    assert.equal(first.status, 200);
    assert.equal(first.body.note, note);
    assert.equal((await c().post("/v1/drops/read", { dropId })).status, 410);
    assert.equal((await c().post("/v1/drops/status", { dropId })).status, 410);
    assert.equal((await dropHook(dropId, "state")).exists, false);
  });

  test("can be closed by their owner before anyone reads them", async () => {
    const { dropId, ownerSecret } = await newDrop("note", { ttl: "1h", note: sealed() });
    assert.equal((await c().post("/v1/drops/manage", { dropId, ownerSecret, op: "close" })).status, 200);
    assert.equal((await c().post("/v1/drops/read", { dropId })).status, 410);
  });
});

describe("contact links", () => {
  test("take one knock per chat, from its creator, once the bundle is out", async () => {
    const { dropId, ownerSecret } = await newDrop("alias");
    const chat = await openChat(c());
    const knock = (over = {}) => c().post("/v1/drops/knock", { dropId, sealed: sealed(), code: chat.code, seatSecret: chat.creator.seatSecret, ...over });
    assert.equal((await knock({ seatSecret: newSecret() })).status, 403);
    assert.equal((await knock()).status, 201);
    const twice = await knock();
    assert.equal(twice.status, 409);
    assert.equal(twice.body.code, "KNOCKED");

    // A chat whose bundle isn't published yet can't knock: its invite couldn't be checked.
    const bare = newDevice();
    const created = await createChat(c(), bare);
    const early = await c().post("/v1/drops/knock", { dropId, sealed: sealed(), code: created.body.code, seatSecret: bare.seatSecret });
    assert.equal(early.status, 409);
    assert.equal(early.body.code, "NO_BUNDLE");

    const before = await dropHook(dropId, "state");
    const took = await c().post("/v1/drops/take", { dropId, ownerSecret });
    assert.equal(took.body.items.length, 1);
    assert.equal(took.body.state, "open");
    assert.ok(took.body.expiresAt >= before.now + 29 * 86_400_000, "a take restarts the idle clock");
    assert.equal((await dropHook(dropId, "state")).items, 0);
  });

  test("refuse knocks while paused, and past ten an hour", async () => {
    const { dropId, ownerSecret } = await newDrop("alias");
    const knockFrom = async () => {
      const chat = await openChat(c());
      const r = await c().post("/v1/drops/knock", { dropId, sealed: sealed(), code: chat.code, seatSecret: chat.creator.seatSecret });
      chat.sock.close();
      return r;
    };
    assert.equal((await c().post("/v1/drops/manage", { dropId, ownerSecret, op: "pause" })).body.state, "paused");
    assert.equal((await knockFrom()).body.code, "PAUSED");
    assert.equal((await c().post("/v1/drops/manage", { dropId, ownerSecret, op: "resume" })).body.state, "open");
    for (let i = 0; i < 10; i++) assert.equal((await knockFrom()).status, 201);
    const eleventh = await knockFrom();
    assert.equal(eleventh.status, 429);
    await dropHook(dropId, "clock", { offsetMs: 61 * 60_000 });
    assert.equal((await knockFrom()).status, 201);
  });

  test("push each registered device, signed with VAPID, and forget gone endpoints", async () => {
    const { dropId, ownerSecret } = await newDrop("alias");
    const endpoint = `${pushBase}push/${newId()}`;
    const bad = await c().post("/v1/drops/manage", { dropId, ownerSecret, op: "subscribe", endpoint: "https://evil.example/push" });
    assert.equal(bad.status, 400);
    assert.equal((await c().post("/v1/drops/manage", { dropId, ownerSecret, op: "subscribe", endpoint })).status, 200);
    assert.deepEqual((await dropHook(dropId, "state")).endpoints, [endpoint]);

    pushes.length = 0;
    const chat = await openChat(c());
    assert.equal((await c().post("/v1/drops/knock", { dropId, sealed: sealed(), code: chat.code, seatSecret: chat.creator.seatSecret })).status, 201);
    assert.equal(pushes.length, 1);
    const p = pushes[0];
    assert.equal(p.headers["content-length"], "0");
    assert.equal(p.headers.ttl, "86400");
    const m = /^vapid t=([^,]+), k=(.+)$/.exec(p.headers.authorization);
    assert.ok(m, p.headers.authorization);
    assert.equal(m[2], VAPID_PUBLIC);
    const [h, claims, sig] = m[1].split(".");
    const body = JSON.parse(Buffer.from(claims, "base64url"));
    assert.equal(body.aud, new URL(pushBase).origin);
    assert.equal(body.sub, "mailto:test@example.com");
    assert.ok(verify("sha256", Buffer.from(`${h}.${claims}`), { key: vapid.publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(sig, "base64url")));

    pushStatus = 410;
    const chat2 = await openChat(c());
    await c().post("/v1/drops/knock", { dropId, sealed: sealed(), code: chat2.code, seatSecret: chat2.creator.seatSecret });
    pushStatus = 201;
    assert.deepEqual((await dropHook(dropId, "state")).endpoints, []);
  });

  test("can't be put to, read, or knocked as another kind", async () => {
    const alias = await newDrop("alias");
    assert.equal((await c().post("/v1/drops/put", { dropId: alias.dropId, sealed: sealed() })).body.code, "WRONG_KIND");
    assert.equal((await c().post("/v1/drops/read", { dropId: alias.dropId })).status, 410);
    const req = await newDrop("request", { ttl: "1h" });
    const chat = await openChat(c());
    const k = await c().post("/v1/drops/knock", { dropId: req.dropId, sealed: sealed(), code: chat.code, seatSecret: chat.creator.seatSecret });
    assert.equal(k.body.code, "WRONG_KIND");
  });
});

describe("take-many", () => {
  test("answers each drop as a single take would, in one request", async () => {
    const a = await newDrop("alias");
    const r = await newDrop("request", { ttl: "1h" });
    const v = await newDrop("vault");
    const missing = { dropId: newId(), ownerSecret: newSecret() };
    await c().post("/v1/drops/put", { dropId: r.dropId, sealed: sealed() });
    const res = await c().post("/v1/drops/take-many", {
      drops: [a, r, v, missing, { dropId: a.dropId, ownerSecret: newSecret() }].map(({ dropId, ownerSecret }) => ({ dropId, ownerSecret })),
    });
    assert.equal(res.status, 200);
    const [ta, tr, tv, tm, wrong] = res.body.drops;
    assert.deepEqual([ta.ok, ta.take.items.length, ta.dropId], [true, 0, a.dropId]);
    assert.deepEqual([tr.ok, tr.take.state, tr.take.items.length], [true, "done", 1]);
    assert.equal(tv.ok, true);
    assert.deepEqual([tm.ok, tm.status], [false, 403]);
    assert.deepEqual([wrong.ok, wrong.status], [false, 403]);
  });

  test("refuses an empty list, more than 20, or a malformed entry", async () => {
    const one = { dropId: newId(), ownerSecret: newSecret() };
    for (const drops of [[], Array(21).fill(one), [one, { dropId: "x", ownerSecret: one.ownerSecret }], "nope"])
      assert.equal((await c().post("/v1/drops/take-many", { drops })).status, 400);
  });
});

describe("acked takes", () => {
  test("a kept answer is handed over again until acked, then the request is done", async () => {
    const { dropId, ownerSecret } = await newDrop("request", { ttl: "1h" });
    const answer = sealed();
    await c().post("/v1/drops/put", { dropId, sealed: answer });
    const first = await c().post("/v1/drops/take", { dropId, ownerSecret, keep: true });
    // The response was "lost": the same answer comes back.
    const again = await c().post("/v1/drops/take", { dropId, ownerSecret, keep: true });
    assert.deepEqual([first.body.state, again.body.state], ["filled", "filled"]);
    assert.deepEqual(again.body.items, first.body.items);
    assert.equal(again.body.items[0].sealed, answer);
    const ack = { dropId, ownerSecret, keep: true, ack: [first.body.items[0].id] };
    const acked = await c().post("/v1/drops/take", ack);
    assert.deepEqual([acked.body.state, acked.body.items.length], ["done", 0]);
    assert.equal((await dropHook(dropId, "state")).items, 0);
    // A retried ack (its response lost too) is answered the same.
    assert.deepEqual((await c().post("/v1/drops/take", ack)).body.state, "done");
    assert.equal((await c().post("/v1/drops/put", { dropId, sealed: sealed() })).status, 409);
  });

  test("kept knocks stay until acked, and an ack deletes only what it names", async () => {
    const { dropId, ownerSecret } = await newDrop("alias");
    for (let i = 0; i < 2; i++) {
      const chat = await openChat(c());
      assert.equal((await c().post("/v1/drops/knock", { dropId, sealed: sealed(), code: chat.code, seatSecret: chat.creator.seatSecret })).status, 201);
      chat.sock.close();
    }
    const kept = await c().post("/v1/drops/take-many", { drops: [{ dropId, ownerSecret, keep: true }] });
    const items = kept.body.drops[0].take.items;
    assert.equal(items.length, 2);
    const left = await c().post("/v1/drops/take", { dropId, ownerSecret, keep: true, ack: [items[0].id] });
    assert.deepEqual(left.body.items.map((i) => i.id), [items[1].id]);
    // An ack without keep deletes what it names, then hands over and deletes the rest, as before.
    const rest = await c().post("/v1/drops/take", { dropId, ownerSecret, ack: [items[0].id] });
    assert.deepEqual(rest.body.items.map((i) => i.id), [items[1].id]);
    assert.equal((await dropHook(dropId, "state")).items, 0);
  });

  test("refuse a malformed keep or ack, in a take or a take-many", async () => {
    const { dropId, ownerSecret } = await newDrop("alias");
    const id = crypto.randomUUID();
    for (const bad of [{ keep: "yes" }, { ack: id }, { ack: ["nope"] }, { ack: Array(21).fill(id) }]) {
      assert.equal((await c().post("/v1/drops/take", { dropId, ownerSecret, ...bad })).status, 400, JSON.stringify(bad));
      assert.equal((await c().post("/v1/drops/take-many", { drops: [{ dropId, ownerSecret, ...bad }] })).status, 400);
    }
  });

  test("a vault ignores an ack: its backup stays", async () => {
    const { dropId, ownerSecret } = await newDrop("vault");
    await c().post("/v1/drops/save", { dropId, ownerSecret, sealed: sealed() });
    const [item] = (await c().post("/v1/drops/take", { dropId, ownerSecret })).body.items;
    assert.equal((await c().post("/v1/drops/take", { dropId, ownerSecret, ack: [item.id] })).body.items.length, 1);
  });
});

describe("vaults", () => {
  test("keep one backup, replaced whole by its owner, and handed back on every take", async () => {
    const { dropId, ownerSecret, status } = await newDrop("vault");
    assert.equal(status, 201);
    const first = sealed(300);
    const second = sealed(400);
    assert.equal((await c().post("/v1/drops/save", { dropId, ownerSecret, sealed: first })).status, 200);
    assert.deepEqual((await c().post("/v1/drops/take", { dropId, ownerSecret })).body.items.map((i) => i.sealed), [first]);
    assert.equal((await c().post("/v1/drops/save", { dropId, ownerSecret, sealed: second })).status, 200);
    for (let i = 0; i < 2; i++)
      assert.deepEqual((await c().post("/v1/drops/take", { dropId, ownerSecret })).body.items.map((i) => i.sealed), [second]);
    assert.equal((await c().post("/v1/drops/save", { dropId, ownerSecret: newSecret(), sealed: first })).status, 403);
    assert.equal((await c().post("/v1/drops/save", { dropId, ownerSecret, sealed: "!" })).status, 400);
  });

  test("can't be answered, read or paused, nor an alias saved to; idle 30 days, then gone", async () => {
    const v = await newDrop("vault");
    assert.equal((await c().post("/v1/drops/put", { dropId: v.dropId, sealed: sealed() })).status, 409);
    assert.equal((await c().post("/v1/drops/read", { dropId: v.dropId })).status, 410);
    assert.equal((await c().post("/v1/drops/manage", { dropId: v.dropId, ownerSecret: v.ownerSecret, op: "pause" })).status, 409);
    const a = await newDrop("alias");
    assert.equal((await c().post("/v1/drops/save", { dropId: a.dropId, ownerSecret: a.ownerSecret, sealed: sealed() })).status, 409);
    await dropHook(v.dropId, "clock", { offsetMs: 31 * 86_400_000 });
    await dropHook(v.dropId, "alarm");
    assert.equal((await c().post("/v1/drops/status", { dropId: v.dropId })).status, 410);
  });
});

describe("creates", () => {
  test("refuse malformed bodies", async () => {
    const base = { dropId: newId(), ownerSecretHash: sha256Hex(newSecret()) };
    for (const body of [
      { ...base, kind: "request" },
      { ...base, kind: "request", ttl: "2h" },
      { ...base, kind: "alias", ttl: "1h" },
      { ...base, kind: "vault", ttl: "1h" },
      { ...base, kind: "note", ttl: "1h" },
      { ...base, kind: "note", ttl: "1h", note: "x".repeat(12 * 1024 + 1) },
      { ...base, kind: "request", ttl: "1h", note: "abc" },
      { ...base, kind: "other", ttl: "1h" },
      { ...base, kind: "request", ttl: "1h", dropId: "short" },
    ])
      assert.equal((await c().post("/v1/drops", body)).status, 400, JSON.stringify(body).slice(0, 80));
  });

  test("refuse an id that already exists", async () => {
    const d = await newDrop("request", { ttl: "1h" });
    const again = await c().post("/v1/drops", { kind: "request", dropId: d.dropId, ownerSecretHash: sha256Hex(newSecret()), ttl: "1h" });
    assert.equal(again.status, 409);
  });

  test("allow two a minute from one address", async () => {
    const ip = "203.0.113.9";
    assert.equal((await newDrop("request", { ttl: "1h" }, capped, ip)).status, 201);
    assert.equal((await newDrop("alias", {}, capped, ip)).status, 201);
    const third = await newDrop("request", { ttl: "1h" }, capped, ip);
    assert.equal(third.status, 429);
    assert.equal(third.body.code, "RATE_LIMITED");
  });

  test("stop at the day's cap, across addresses", async () => {
    // The two above used it up.
    const other = await newDrop("request", { ttl: "1h" }, capped, "203.0.113.10");
    assert.equal(other.status, 503);
    assert.equal(other.body.code, "BUSY");
  });

  test("push key is served only when VAPID is set", async () => {
    assert.equal((await c().get("/v1/push/key")).body.publicKey, VAPID_PUBLIC);
    assert.equal((await c(capped).get("/v1/push/key")).status, 404);
  });
});

test("storage holds no drop id or owner secret", async () => {
  const d = await newDrop("request", { ttl: "1h" });
  await c().post("/v1/drops/put", { dropId: d.dropId, sealed: sealed() });
  const a = await newDrop("alias");
  await c().post("/v1/drops/manage", { dropId: a.dropId, ownerSecret: a.ownerSecret, op: "pause" });
  await worker.stop();
  const hits = search(worker.persistDir, { requestId: d.dropId, requestSecret: d.ownerSecret, aliasId: a.dropId, aliasSecret: a.ownerSecret });
  assert.deepEqual(hits, []);
});

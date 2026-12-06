// C6 (docs/plans/cf-backend/PLAN.md, S3): the room's protections against `wrangler dev --local`.
// The Worker runs with TEST_LIMITS "on", so the per-IP and per-socket limits apply as in production
// (the harness turns them off for other suites). Each test uses its own client IPs, so their
// per-IP counts don't mix.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { connect } from "node:net";
import { after, before, describe, test } from "node:test";
import {
  ChatEvents,
  E2EE_PROTOCOL,
  ORIGIN,
  client,
  createChat,
  encrypt,
  hello,
  joinChat,
  newDevice,
  openChat,
  rawSocket,
  roomHook,
  roomRef,
  send,
  startWorker,
} from "./harness.mjs";

let worker;
let capped;
/** As production runs: TEST_HOOKS off, so the other test switches must have no effect. */
let production;
/** Turnstile on, with Cloudflare's always-failing test secret: siteverify is really called. */
let guarded;

before(async () => {
  [worker, capped, production, guarded] = await Promise.all([
    startWorker({ vars: { TEST_LIMITS: "on" } }),
    startWorker({ vars: { DAILY_CHAT_CAP: "2" } }),
    // Empty, as close to unset as `--var` allows: production never sets it.
    startWorker({ vars: { TEST_HOOKS: "", TEST_LIMITS: "off", TEST_METRICS: "on" } }),
    startWorker({
      vars: {
        TURNSTILE: "on",
        TURNSTILE_SECRET: "2x0000000000000000000000000000000AA",
        TURNSTILE_SECRET_INVISIBLE: "2x0000000000000000000000000000000AA",
        TURNSTILE_HOSTNAMES: "example.com",
      },
    }),
  ]);
});

after(async () => {
  for (const w of [worker, capped, production, guarded]) {
    await w?.stop();
    w?.cleanup();
  }
});

/** A client with an IP of its own (a new IPv6 /48 each time), so its per-IP count starts at zero. */
let nextNet = 1;
function fresh(w = worker) {
  const ip = `2001:db8:${(nextNet++).toString(16)}::7`;
  return { ...client(w, { ip }), ip };
}
const emit = (sock, ev, data) => sock.raw(JSON.stringify({ ev, data }));
const clockBy = async (chat, ms) => {
  const { now } = await roomHook(worker, chat.code, "state");
  return roomHook(worker, chat.code, "clock", { offsetMs: now - Date.now() + ms });
};

/** A chat whose two seats are on sockets from two different IPs, as two people's would be. */
async function full() {
  const chat = await openChat(fresh());
  return joinChat(fresh(), chat);
}

/** The status line of a raw WebSocket upgrade, which a WHATWG client can't see. */
function upgradeStatus(path, headers) {
  const { hostname, port } = new URL(worker.base);
  return new Promise((resolve, reject) => {
    const s = connect(Number(port), hostname, () => {
      const lines = Object.entries({
        Host: `${hostname}:${port}`,
        Upgrade: "websocket",
        Connection: "Upgrade",
        "Sec-WebSocket-Key": randomBytes(16).toString("base64"),
        "Sec-WebSocket-Version": "13",
        ...headers,
      }).map(([k, v]) => `${k}: ${v}`);
      s.write(`GET ${path} HTTP/1.1\r\n${lines.join("\r\n")}\r\n\r\n`);
    });
    s.once("data", (d) => {
      resolve(Number(d.toString("latin1").split(" ")[1]));
      s.destroy();
    });
    s.once("error", reject);
  });
}

describe("the upgrade", () => {
  test("a wrong or missing Origin is 403, and the brand site's origin is refused too", async () => {
    const chat = await openChat(fresh());
    const path = `/v1/rooms/${chat.ref}/ws`;
    const ip = { "cf-connecting-ip": "203.0.113.31" };
    assert.equal(await upgradeStatus(path, { ...ip, Origin: ORIGIN }), 101);
    assert.equal(await upgradeStatus(path, { ...ip, Origin: "https://evil.example" }), 403);
    assert.equal(await upgradeStatus(path, { ...ip, Origin: "https://brnr.ashwinsathian.com" }), 403);
    assert.equal(await upgradeStatus(path, ip), 403);
  });

  test("a missing chat is accepted, told CHAT_NOT_FOUND and closed 4404; an ended one CHAT_ENDED and 4410", async () => {
    const c = fresh();
    const gone = c.socket(await roomRef("0000000000zz"));
    assert.deepEqual((await gone.next(ChatEvents.Error)).data, { code: "CHAT_NOT_FOUND" });
    assert.equal((await gone.closed).code, 4404);
    const chat = await full();
    await chat.sock.request(ChatEvents.PanicWipe, { chatId: chat.code });
    const late = fresh().socket(chat.ref);
    assert.equal((await late.next(ChatEvents.Error)).data.code, "CHAT_ENDED");
    assert.equal((await late.closed).code, 4410);
  });

  // `wrangler dev` fills in CF-Connecting-IP itself (127.0.0.1) when a request has none, so this
  // case calls src/limits.ts directly; index.ts refuses with missingIp() whenever ipKey is null.
  test("a request without CF-Connecting-IP has no rate-limit key and gets 503", async () => {
    const { ipKey, missingIp } = await import("../src/limits.ts");
    const at = (ip) => new Request("https://x/", ip === undefined ? {} : { headers: { "cf-connecting-ip": ip } });
    assert.equal(ipKey(at(undefined)), null);
    assert.equal(ipKey(at("  ")), null);
    assert.equal(missingIp().status, 503);
    assert.equal(ipKey(at("203.0.113.9")), "203.0.113.9");
    assert.equal(ipKey(at("2001:DB8:ab:1::9")), ipKey(at("2001:db8:ab::7")));
    assert.notEqual(ipKey(at("2001:db8:ac::7")), ipKey(at("2001:db8:ab::7")));
  });

  test("a room's upgrade carries the Upgrade header and no client-identifying header", async () => {
    const { withoutIp } = await import("../src/limits.ts");
    const sent = new Request("https://x/v1/rooms/r/ws", {
      headers: {
        upgrade: "websocket",
        "cf-connecting-ip": "203.0.113.9",
        "x-forwarded-for": "203.0.113.9",
        "x-real-ip": "203.0.113.9",
        "true-client-ip": "203.0.113.9",
        "cf-ipcountry": "NZ",
        "user-agent": "probe",
        "sec-websocket-protocol": "brnr.v1, brnr.seat.x",
      },
    });
    const got = withoutIp(sent);
    assert.equal(got.url, sent.url);
    assert.deepEqual([...got.headers.keys()].sort(), ["sec-websocket-protocol", "upgrade"]);
    assert.equal(got.headers.get("sec-websocket-protocol"), "brnr.v1, brnr.seat.x");
  });
});

describe("sockets with no hello", () => {
  test("any other frame gets NOT_READY and closes the socket", async () => {
    const chat = await openChat(fresh());
    const bare = fresh().socket(chat.ref);
    assert.deepEqual(await bare.request(ChatEvents.SendMessage, { chatId: chat.code, bodyType: "e2ee", body: "x" }), {
      ok: false,
      code: "NOT_READY",
    });
    assert.equal((await bare.closed).code, 1008);
    const pinger = fresh().socket(chat.ref);
    await pinger.raw("ping");
    assert.equal((await pinger.closed).code, 1008);
  });

  test("the sweep closes a socket that never said hello", async () => {
    const chat = await full();
    const bare = fresh().socket(chat.ref);
    await bare.open;
    await clockBy(chat, 11_000);
    await roomHook(worker, chat.code, "alarm");
    assert.equal((await bare.closed).code, 1008);
    // Seated sockets stay.
    assert.equal((await send(chat, chat.jsock, chat.joiner, chat.creator, "still here")).ok, true);
  });

  test("a room holds 8 sockets: the 9th is refused while the others are new, then takes the oldest silent one's slot", async () => {
    const chat = await full();
    const bare = [];
    for (let i = 0; i < 6; i++) {
      const s = fresh().socket(chat.ref);
      await s.open;
      bare.push(s);
    }
    const ninth = fresh().socket(chat.ref);
    assert.deepEqual((await ninth.next(ChatEvents.Error)).data, { code: "BUSY" });
    assert.equal((await ninth.closed).code, 1008);
    await clockBy(chat, 11_000);
    const tenth = fresh().socket(chat.ref);
    assert.equal((await bare[0].closed).code, 1008);
    assert.equal((await hello(tenth, chat.code, chat.joiner, "rejoin")).ok, true);
  });
});

describe("per-socket limits", () => {
  test("sends: 30 a minute, then RATE_LIMITED until the minute turns", async () => {
    const chat = await full();
    for (let i = 0; i < 30; i++) assert.equal((await send(chat, chat.jsock, chat.joiner, chat.creator, `m${i}`)).ok, true, `send ${i}`);
    assert.deepEqual(await send(chat, chat.jsock, chat.joiner, chat.creator, "one more"), { ok: false, code: "RATE_LIMITED" });
    await clockBy(chat, 61_000);
    assert.equal((await send(chat, chat.jsock, chat.joiner, chat.creator, "next minute")).ok, true);
  });

  test("typing: 12 a minute are relayed, the 13th is refused and not relayed", async () => {
    const chat = await full();
    const typing = { chatId: chat.code, participantId: chat.joiner.deviceId };
    for (let i = 0; i < 13; i++) await emit(chat.jsock, ChatEvents.TypingStart, typing);
    assert.deepEqual((await chat.jsock.next(ChatEvents.Error)).data, { code: "RATE_LIMITED" });
    for (let i = 0; i < 12; i++) await chat.sock.next(ChatEvents.TypingStart);
    await assert.rejects(chat.sock.next(ChatEvents.TypingStart, 300), /timed out/);
  });

  test("ping: 2 a minute get pong, the 3rd RATE_LIMITED", async () => {
    const chat = await full();
    for (let i = 0; i < 3; i++) await chat.jsock.raw("ping");
    await chat.jsock.next("pong");
    await chat.jsock.next("pong");
    assert.deepEqual((await chat.jsock.next(ChatEvents.Error)).data, { code: "RATE_LIMITED" });
    await assert.rejects(chat.jsock.next("pong", 300), /timed out/);
  });

  test("a socket past twice a limit is closed with 1008: refused frames are still billed", async () => {
    const chat = await full();
    const typing = { chatId: chat.code, participantId: chat.joiner.deviceId };
    for (let i = 0; i < 25; i++) await emit(chat.jsock, ChatEvents.TypingStart, typing);
    assert.deepEqual(await chat.jsock.closed, { code: 1008, reason: "RATE_LIMITED" });
    // The seat itself stays: a new socket rejoins.
    assert.equal((await hello(fresh().socket(chat.ref), chat.code, chat.joiner, "rejoin")).ok, true);
  });

  test("the limits live in the socket's attachment, so they hold after the room hibernates", async () => {
    const chat = await full();
    for (let i = 0; i < 30; i++) await send(chat, chat.jsock, chat.joiner, chat.creator, `m${i}`);
    // About 10 s idle lets the runtime hibernate the room; its constructor runs again on the next frame.
    await new Promise((r) => setTimeout(r, 12_000));
    assert.deepEqual(await send(chat, chat.jsock, chat.joiner, chat.creator, "after sleep"), { ok: false, code: "RATE_LIMITED" });
  });
});

describe("seats and expiry", () => {
  test("an oversized frame closes even a seated socket with 1009", async () => {
    const chat = await full();
    await chat.jsock.raw("x".repeat(48 * 1024 + 1));
    assert.equal((await chat.jsock.closed).code, 1009);
  });

  test("a seat can't delete another seat's message", async () => {
    const chat = await full();
    const sent = await send(chat, chat.jsock, chat.joiner, chat.creator, "mine");
    assert.deepEqual(await chat.sock.request(ChatEvents.DeleteMessage, { chatId: chat.code, messageId: sent.messageId }), {
      ok: false,
      code: "FORBIDDEN",
    });
  });

  test("sync never hands out a message past its expiresAt, even before the sweep deletes it", async () => {
    const chat = await joinChat(fresh(), await openChat(fresh(), "1h"));
    const sent = await send(chat, chat.jsock, chat.joiner, chat.creator, "an hour");
    await clockBy(chat, Date.parse(sent.expiresAt) - Date.now() + 1000);
    const ack = await hello(fresh().socket(chat.ref), chat.code, chat.creator, "rejoin");
    assert.deepEqual(ack.sync.ids, []);
    assert.deepEqual(ack.sync.messages, []);
  });
});

describe("the per-IP limit and the daily cap", () => {
  test("one IP gets 10 room requests a minute, shared by every route; the 11th is 429", async () => {
    const c = fresh();
    const creator = newDevice();
    const created = await createChat(c, creator);
    assert.equal(created.status, 201);
    const ref = await roomRef(created.body.code);
    for (let i = 0; i < 8; i++) assert.equal((await c.post("/v1/chats/availability", { code: created.body.code })).status, 200, `lookup ${i}`);
    const tenth = c.socket(ref);
    await tenth.open;
    assert.equal((await c.post("/v1/chats/availability", { code: created.body.code })).status, 429);
    assert.equal((await c.post("/v1/chats/block", { code: created.body.code, seatSecret: creator.seatSecret })).status, 429);
    assert.equal((await createChat(c, newDevice())).status, 429);
    assert.equal(await upgradeStatus(`/v1/rooms/${ref}/ws`, { Origin: ORIGIN, "cf-connecting-ip": c.ip }), 429);
    // Another network is unaffected, and an IPv6 /48 is one key.
    assert.equal((await fresh().post("/v1/chats/availability", { code: created.body.code })).status, 200);
    const sibling = client(worker, { ip: c.ip.replace("::7", ":1::9") });
    assert.equal((await sibling.post("/v1/chats/availability", { code: created.body.code })).status, 429);
  });

  test("the daily cap: past DAILY_CHAT_CAP creates, a create is 503 BUSY until the next UTC day", async () => {
    const c = fresh(capped);
    const codes = [];
    for (let i = 0; i < 2; i++) {
      const r = await createChat(c, newDevice());
      assert.equal(r.status, 201);
      codes.push(r.body.code);
    }
    assert.deepEqual(await createChat(c, newDevice()), { status: 503, body: { code: "BUSY" } });
    // Open chats keep working.
    assert.equal((await c.post("/v1/chats/availability", { code: codes[0] })).body.status, "waiting");
    const quota = (op, data = {}) =>
      fetch(`${capped.base}/__test/quota`, {
        method: "POST",
        headers: { "content-type": "application/json", "cf-connecting-ip": "198.51.100.250" },
        body: JSON.stringify({ op, ...data }),
      }).then((r) => r.json());
    const { now } = await quota("state");
    const nextDay = Math.ceil((now + 1) / 86_400_000) * 86_400_000;
    await quota("clock", { offsetMs: nextDay - Date.now() + 1000 });
    assert.equal((await createChat(c, newDevice())).status, 201);
    // The quota object keeps one count, for the current day, and nothing about who created what.
    const state = await quota("state");
    assert.deepEqual(state.days, [{ day: new Date(nextDay).toISOString().slice(0, 10), count: 1 }]);
  });
});

// S3 review (red team): a client that isn't a browser can ignore the room's close and keep
// writing. Those frames are billed, but the room must never serve them.
describe("a client that ignores the room's close", () => {
  const until = async (pred, ms = 5000) => {
    for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 25))) if (pred()) return true;
    return false;
  };
  const claim = (raw, chat, device) =>
    raw.sendText(
      JSON.stringify({
        id: 1,
        ev: ChatEvents.ClientHello,
        data: {
          chatId: chat.code,
          intent: "claim",
          seatSecret: device.seatSecret,
          e2eeDevice: { deviceId: device.deviceId, boxPk: device.identity.boxPk },
          e2eeProtocol: E2EE_PROTOCOL,
        },
      }),
    );

  test("a ninth socket refused with BUSY can't go on to take a seat", async () => {
    const chat = await openChat(fresh());
    for (let i = 0; i < 7; i++) await fresh().socket(chat.ref).open;
    const ninth = rawSocket(worker, chat.ref, fresh().ip);
    assert.equal(await ninth.opened, 101);
    assert.ok(await until(() => ninth.closeCode !== null), "the room closed the ninth socket");
    assert.equal(ninth.closeCode, 1008);
    claim(ninth, chat, newDevice());
    await assert.rejects(chat.sock.next(ChatEvents.ParticipantJoined, 2000), /timed out/);
    ninth.destroy();
  });

  test("a socket closed for breaching its limit can't go on sending messages", async () => {
    const chat = await openChat(fresh());
    const joiner = newDevice();
    const raw = rawSocket(worker, chat.ref, fresh().ip);
    assert.equal(await raw.opened, 101);
    claim(raw, chat, joiner);
    await chat.sock.next(ChatEvents.ParticipantJoined);
    // 5 pings: past twice the ping limit (2), so the room closes the socket.
    for (let i = 0; i < 5; i++) raw.sendText("ping");
    assert.ok(await until(() => raw.closeCode !== null), "the room closed the socket");
    assert.equal(raw.closeCode, 1008);
    // The client never answers the close, yet the creator hears the joiner go offline at once.
    assert.deepEqual((await chat.sock.next(ChatEvents.Presence, 2000)).data, { participantId: joiner.deviceId, online: false });
    await clockBy(chat, 61_000);
    const body = encrypt(chat.code, joiner, chat.creator, "after the close", chat);
    raw.sendText(JSON.stringify({ id: 2, ev: ChatEvents.SendMessage, data: { chatId: chat.code, bodyType: "e2ee", body } }));
    await assert.rejects(chat.sock.next(ChatEvents.MessageCreated, 2000), /timed out/);
    raw.destroy();
  });
});

test("with TEST_HOOKS off, as in production, the test routes are 404 and the limits apply whatever TEST_LIMITS says", async () => {
  for (const path of ["/__test/room", "/__test/quota"]) {
    const r = await fetch(`${production.base}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "cf-connecting-ip": "198.51.100.251" },
      body: JSON.stringify({ code: "0000000000zz", op: "state" }),
    });
    assert.equal(r.status, 404, path);
  }
  const c = client(production, { ip: "198.51.100.252" });
  for (let i = 0; i < 10; i++) assert.equal((await c.post("/v1/chats/availability", { code: "0000000000zz" })).status, 200, `request ${i}`);
  assert.equal((await c.post("/v1/chats/availability", { code: "0000000000zz" })).status, 429);
});

describe("Turnstile on create (review W3)", () => {
  test("a create without a token, or with one siteverify refuses, is 403 CHALLENGE and takes none of the day's chats", async () => {
    const quotaDays = async () => (await client(guarded).post("/__test/quota", { op: "state" })).body.days;
    const before = await quotaDays();
    const body = (over) => ({ chatTtl: "24h", deviceId: randomUUID(), boxPk: "A".repeat(43), seatSecretHash: "0".repeat(64), ...over });
    const token = "XXXX.DUMMY.TOKEN.XXXX";
    const tries = [{}, { turnstile: "" }, { turnstile: 42 }, { turnstile: token }, { turnstile: token, turnstileWidget: "invisible" }, { turnstile: token, turnstileWidget: "other" }];
    for (const over of tries) {
      const r = await fresh(guarded).post("/v1/chats", body(over));
      assert.equal(r.status, 403, JSON.stringify(over));
      assert.deepEqual(r.body, { code: "CHALLENGE" });
    }
    assert.deepEqual(await quotaDays(), before);
  });
});

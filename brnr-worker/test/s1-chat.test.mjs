// C1 (docs/plans/cf-backend/PLAN.md, S1): one chat, one message, against `wrangler dev --local`.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import {
  CHAT_ID_REGEX,
  ChatEvents,
  client,
  createChat,
  e2ee,
  encrypt,
  decrypt,
  founding,
  hello,
  newDevice,
  roomRef,
  roomTables,
  startWorker,
} from "./harness.mjs";

let worker;
let c;
const requestLines = [];
const codes = [];

before(async () => {
  worker = await startWorker();
  c = client(worker, { requestLines });
});

after(async () => {
  await worker?.stop();
  worker?.cleanup();
});

/** A chat with its creator's bundle published and the creator's socket seated. */
async function openChat() {
  const creator = newDevice();
  const created = await createChat(c, creator);
  assert.equal(created.status, 201);
  const { code } = created.body;
  codes.push(code);
  const ref = await roomRef(code);
  const { bundle, invite } = founding(code, creator);
  const sock = c.socket(ref);
  assert.equal((await hello(sock, code, creator)).ok, true);
  const published = await sock.request(ChatEvents.PrekeyBundlePublish, {
    v: 3,
    chatId: code,
    participantId: creator.deviceId,
    bundle,
  });
  assert.deepEqual(published, { ok: true });
  return { code, ref, creator, bundle, invite, sock, chatEndsAt: created.body.chatEndsAt };
}

/** openChat plus a joiner that claimed seat 2. */
async function fullChat() {
  const chat = await openChat();
  const joiner = newDevice();
  const jsock = c.socket(chat.ref);
  const ack = await hello(jsock, chat.code, joiner, "claim");
  assert.equal(ack.ok, true, JSON.stringify(ack));
  await chat.sock.next(ChatEvents.ParticipantJoined);
  return { ...chat, joiner, jsock };
}

describe("health and status", () => {
  test("/v1/health and /__brnr/status answer in the fallback's shape", async () => {
    assert.deepEqual(await c.get("/v1/health"), { status: 200, body: { status: "ok" } });
    const status = await c.get("/__brnr/status");
    assert.equal(status.status, 200);
    assert.deepEqual(Object.keys(status.body).sort(), ["checkedAt", "up"]);
    assert.equal(status.body.up, true);
    assert.ok(Math.abs(Date.parse(status.body.checkedAt) - Date.now()) < 60_000);
  });

  test("any other path is 404", async () => {
    assert.equal((await c.get("/v1/auth/burner")).status, 404);
    assert.equal((await c.get("/socket.io/")).status, 404);
    assert.equal((await c.post("/v1/chats/nope", {})).status, 404);
  });
});

describe("create and availability", () => {
  test("create returns {code, chatEndsAt}", async () => {
    const r = await createChat(c, newDevice());
    assert.equal(r.status, 201);
    assert.deepEqual(Object.keys(r.body).sort(), ["chatEndsAt", "code"]);
    assert.match(r.body.code, CHAT_ID_REGEX);
    codes.push(r.body.code);
    assert.ok(Math.abs(r.body.chatEndsAt - (Date.now() + 86_400_000)) < 60_000);
  });

  test("create refuses a malformed body", async () => {
    const d = newDevice();
    const r = await c.post("/v1/chats", { chatTtl: "2h", deviceId: d.deviceId, boxPk: d.identity.boxPk, seatSecretHash: d.seatSecretHash });
    assert.equal(r.status, 400);
  });

  test("availability: waiting with the bundle, then unavailable once full", async () => {
    const chat = await openChat();
    const waiting = await c.post("/v1/chats/availability", { code: chat.code });
    assert.equal(waiting.status, 200);
    assert.equal(waiting.body.status, "waiting");
    assert.equal(e2ee.canonicalJson(waiting.body.bundle), e2ee.canonicalJson(chat.bundle));

    assert.equal((await hello(c.socket(chat.ref), chat.code, newDevice(), "claim")).ok, true);
    const full = await c.post("/v1/chats/availability", { code: chat.code });
    assert.deepEqual(full.body, { status: "unavailable" });
  });

  test("a lookup of a missing chat writes nothing and creates no schema", async () => {
    const code = "0123456789ab";
    codes.push(code);
    const r = await c.post("/v1/chats/availability", { code });
    assert.deepEqual(r.body, { status: "not_found" });
    const tables = roomTables(worker, await roomRef(code));
    assert.ok(tables === null || Object.keys(tables).length === 0, `tables: ${JSON.stringify(tables)}`);
  });

  test("a lookup of a live chat writes only its budget unit", async () => {
    const chat = await openChat();
    const before = roomTables(worker, chat.ref);
    await c.post("/v1/chats/availability", { code: chat.code });
    const afterLookup = roomTables(worker, chat.ref);
    assert.equal(afterLookup.chat[0].units, before.chat[0].units + 1);
    // A lookup isn't from a seat, so it also counts in the outsider pool (S2 review).
    assert.equal(afterLookup.chat[0].outsider_units, before.chat[0].outsider_units + 1);
    afterLookup.chat[0].units = before.chat[0].units;
    afterLookup.chat[0].outsider_units = before.chat[0].outsider_units;
    assert.deepEqual(afterLookup, before);
  });
});

describe("socket", () => {
  test("an Origin outside ALLOWED_ORIGINS is refused at the upgrade", async () => {
    const chat = await openChat();
    for (const origin of ["https://evil.example", "https://brnr.ashwinsathian.com"]) {
      const sock = c.socket(chat.ref, { origin });
      await assert.rejects(sock.open);
      assert.notEqual((await sock.closed).code, 1000);
    }
  });

  test("a socket for a missing chat is accepted, sent CHAT_NOT_FOUND and closed with 4404", async () => {
    const code = "zzzzzzzzzzzz";
    codes.push(code);
    const sock = c.socket(await roomRef(code));
    await sock.open;
    assert.deepEqual((await sock.next(ChatEvents.Error)).data, { code: "CHAT_NOT_FOUND" });
    assert.equal((await sock.closed).code, 4404);
  });

  test("frames before the hello get NOT_READY", async () => {
    const chat = await openChat();
    const sock = c.socket(chat.ref);
    const ack = await sock.request(ChatEvents.SendMessage, { chatId: chat.code, bodyType: "e2ee", body: "x" });
    assert.deepEqual(ack, { ok: false, code: "NOT_READY" });
  });
});

describe("hello", () => {
  test("claim seats the joiner and tells the creator; rejoin returns the seat", async () => {
    const chat = await fullChat();
    const again = c.socket(chat.ref);
    const ack = await hello(again, chat.code, chat.joiner, "rejoin");
    assert.equal(ack.ok, true);
    assert.equal(ack.self.participantId, chat.joiner.deviceId);
    assert.deepEqual(ack.roster.map((p) => p.participantId).sort(), [chat.creator.deviceId, chat.joiner.deviceId].sort());
    assert.equal(ack.chatEndsAt, chat.chatEndsAt);
    // The older socket of that seat is moved off.
    await chat.jsock.next(ChatEvents.SeatMoved);
    assert.equal((await chat.jsock.closed).code, 4409);
  });

  test("CHAT_FULL for a third device", async () => {
    const chat = await fullChat();
    assert.deepEqual(await hello(c.socket(chat.ref), chat.code, newDevice(), "claim"), { ok: false, code: "CHAT_FULL" });
  });

  test("NOT_SEATED: a rejoin with no seat, and a wrong seat secret", async () => {
    const chat = await openChat();
    assert.deepEqual(await hello(c.socket(chat.ref), chat.code, newDevice(), "rejoin"), { ok: false, code: "NOT_SEATED" });
    const forged = { ...chat.creator, seatSecret: newDevice().seatSecret };
    assert.deepEqual(await hello(c.socket(chat.ref), chat.code, forged, "rejoin"), { ok: false, code: "NOT_SEATED" });
  });

  test("SEAT_MISMATCH: the right secret with another box key", async () => {
    const chat = await openChat();
    const other = { ...chat.creator, identity: e2ee.generateIdentity(chat.creator.deviceId) };
    assert.deepEqual(await hello(c.socket(chat.ref), chat.code, other, "rejoin"), { ok: false, code: "SEAT_MISMATCH" });
  });

  test("CHAT_NOT_FOUND: a code that doesn't name this room", async () => {
    const chat = await openChat();
    const ack = await hello(c.socket(chat.ref), "abcdefghjkmn", newDevice(), "claim");
    assert.deepEqual(ack, { ok: false, code: "CHAT_NOT_FOUND" });
  });
});

describe("send", () => {
  test("a send reaches the other seat byte-identical, and sync returns the same bytes", async () => {
    const chat = await fullChat();
    const body = encrypt(chat.code, chat.joiner, chat.creator, "hello creator", chat);
    const clientMessageId = randomUUID();
    const ack = await chat.jsock.request(ChatEvents.SendMessage, { chatId: chat.code, bodyType: "e2ee", body, clientMessageId });
    assert.equal(ack.ok, true, JSON.stringify(ack));
    assert.deepEqual(Object.keys(ack).sort(), ["createdAt", "expiresAt", "messageId", "ok", "serverNow"]);
    assert.ok(Math.abs(ack.serverNow - Date.now()) < 60_000);

    const created = await chat.sock.next(ChatEvents.MessageCreated);
    assert.equal(created.data.body, body);
    assert.equal(created.data.messageId, ack.messageId);
    assert.equal(created.data.senderDeviceId, chat.joiner.deviceId);
    assert.equal(decrypt(chat.code, chat.creator, chat.joiner, created.data.body), "hello creator");

    // The creator answers; the joiner reads it.
    const reply = encrypt(chat.code, chat.creator, chat.joiner, "hello joiner", chat);
    assert.equal((await chat.sock.request(ChatEvents.SendMessage, { chatId: chat.code, bodyType: "e2ee", body: reply })).ok, true);
    assert.equal(decrypt(chat.code, chat.joiner, chat.creator, (await chat.jsock.next(ChatEvents.MessageCreated)).data.body), "hello joiner");

    // Stored without the code, handed back with it.
    for (const row of roomTables(worker, chat.ref).message) {
      assert.equal(JSON.parse(row.body).ad.conversationId, undefined);
      assert.ok(!row.body.includes(chat.code));
    }
    const sync = (await hello(c.socket(chat.ref), chat.code, chat.creator, "rejoin")).sync;
    assert.deepEqual(sync.messages.map((m) => m.body), [body, reply]);
    assert.deepEqual(sync.ids, sync.messages.map((m) => m.messageId));
  });

  test("a resent clientMessageId gets the first messageId back and stores nothing new", async () => {
    const chat = await fullChat();
    const body = encrypt(chat.code, chat.joiner, chat.creator, "once", chat);
    const clientMessageId = randomUUID();
    const send = () => chat.jsock.request(ChatEvents.SendMessage, { chatId: chat.code, bodyType: "e2ee", body, clientMessageId });
    const first = await send();
    const second = await send();
    assert.equal(first.ok, true);
    assert.equal(second.messageId, first.messageId);
    assert.equal(roomTables(worker, chat.ref).message.length, 1);
  });

  test("a body that isn't canonical MessageV3 for this chat and these seats is refused", async () => {
    const chat = await fullChat();
    const good = encrypt(chat.code, chat.joiner, chat.creator, "x", chat);
    const parsed = JSON.parse(good);
    // The library won't encrypt under the wrong ad, so these are a real message with its ad edited:
    // the server can't open the AEAD, so the ad is all it can check.
    const withAd = (ad) => e2ee.canonicalJson({ ...parsed, ad: { ...parsed.ad, ...ad } });
    const bad = {
      "not canonical": JSON.stringify(parsed, null, 1),
      "not JSON": "hello",
      "not a MessageV3": e2ee.canonicalJson({ ...parsed, v: 2 }),
      "another chat": withAd({ conversationId: "abcdefghjkmn" }),
      "another recipient": withAd({ recipientDeviceId: newDevice().deviceId }),
      "another sender": withAd({ senderDeviceId: chat.creator.deviceId }),
    };
    assert.equal(withAd({}), good);
    for (const [why, body] of Object.entries(bad)) {
      const ack = await chat.jsock.request(ChatEvents.SendMessage, { chatId: chat.code, bodyType: "e2ee", body });
      assert.deepEqual(ack, { ok: false, code: "BAD_PAYLOAD" }, why);
    }
    assert.equal(roomTables(worker, chat.ref).message.length, 0);
  });
});

describe("review round 1 regressions", () => {
  test("sync returns messages in the order they were stored, even within one millisecond", async () => {
    const chat = await fullChat();
    const bodies = Array.from({ length: 30 }, (_, i) => encrypt(chat.code, chat.joiner, chat.creator, `m${i}`, chat));
    const acks = await Promise.all(
      bodies.map((body) => chat.jsock.request(ChatEvents.SendMessage, { chatId: chat.code, bodyType: "e2ee", body, clientMessageId: randomUUID() })),
    );
    assert.ok(acks.every((a) => a.ok));
    const sync = (await hello(c.socket(chat.ref), chat.code, chat.creator, "rejoin")).sync;
    assert.deepEqual(sync.messages.map((m) => m.body), bodies);
  });

  test("a refused first frame (binary, oversized) still charges its unit", async () => {
    const chat = await openChat();
    for (const frame of [new Uint8Array([1, 2, 3]), "x".repeat(60_000)]) {
      const sock = c.socket(chat.ref);
      await sock.open;
      const before = roomTables(worker, chat.ref).chat[0].units;
      await sock.raw(frame);
      await sock.closed;
      assert.equal(roomTables(worker, chat.ref).chat[0].units, before + 1, typeof frame);
    }
  });
});

describe("URLs", () => {
  test("no request line the clients sent contains a chat code", () => {
    assert.ok(codes.length > 5 && requestLines.length > 10);
    for (const line of requestLines) for (const code of codes) assert.ok(!line.includes(code), `${line} holds ${code}`);
  });
});

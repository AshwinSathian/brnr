// C4 (docs/plans/cf-backend/PLAN.md, S2): the room's lifecycle against `wrangler dev --local`.
// Acks, error codes and broadcasts follow brnr-contracts. In particular:
// a delete is the sender's alone (no delete token is stored), an alarm ends the chat at chatEndsAt
// with reason "expired", the budget ends it with "limit", and a session chat's grace starts at
// create. The Worker runs with TEST_HOOKS=1 (a room clock and an alarm trigger) and a 2 s grace,
// so grace runs on the room's real alarm.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { after, before, describe, test } from "node:test";
import {
  ChatEvents,
  client,
  createChat,
  decrypt,
  encrypt,
  hello,
  joinChat,
  newDevice,
  openChat,
  roomHook,
  roomRef,
  roomTables,
  send,
  startWorker,
} from "./harness.mjs";

const GRACE_SEC = 2;
const DAY = 86_400_000;
let worker;
let c;

before(async () => {
  worker = await startWorker({ vars: { TEST_HOOKS: "1", SESSION_GRACE_SEC: String(GRACE_SEC) } });
  c = client(worker);
});

after(async () => {
  await worker?.stop();
  worker?.cleanup();
});

const full = async (ttl = "24h") => joinChat(c, await openChat(c, ttl));
const emit = (sock, ev, data) => sock.raw(JSON.stringify({ ev, data }));
/** Moves the room's clock so that its now is `at` (epoch ms). */
const clockTo = (chat, at) => roomHook(worker, chat.code, "clock", { offsetMs: at - Date.now() });
const runAlarm = (chat) => roomHook(worker, chat.code, "alarm");
const state = (chat) => roomHook(worker, chat.code, "state");
/**
 * What a new socket to an ended chat hears: the upgrade answers CHAT_ENDED (with reason and by)
 * and closes 4410 before any hello, so the client stops reconnecting.
 */
async function endedAnswer(chat) {
  const sock = c.socket(chat.ref);
  const { data } = await sock.next(ChatEvents.Error);
  assert.equal((await sock.closed).code, 4410);
  return data;
}
/** No event named `ev` arrives within `ms`. */
async function silent(sock, ev, ms = 300) {
  await assert.rejects(sock.next(ev, ms), /timed out/, `${ev} arrived`);
}

describe("delete", () => {
  test("the sender deletes; both seats hear it; a second delete is FORBIDDEN", async () => {
    const chat = await full();
    const sent = await send(chat, chat.jsock, chat.joiner, chat.creator, "to delete");
    await chat.sock.next(ChatEvents.MessageCreated);
    const ack = await chat.jsock.request(ChatEvents.DeleteMessage, { chatId: chat.code, messageId: sent.messageId });
    assert.deepEqual(ack, { ok: true });
    for (const s of [chat.sock, chat.jsock]) {
      const del = (await s.next(ChatEvents.MessageDeleted)).data;
      assert.deepEqual(Object.keys(del).sort(), ["chatId", "deletedAt", "messageId", "requesterDeviceId"]);
      assert.equal(del.messageId, sent.messageId);
      assert.equal(del.chatId, chat.code);
      assert.equal(del.requesterDeviceId, chat.joiner.deviceId);
    }
    assert.equal(roomTables(worker, chat.ref).message.length, 0);
    assert.deepEqual(await chat.jsock.request(ChatEvents.DeleteMessage, { chatId: chat.code, messageId: sent.messageId }), {
      ok: false,
      code: "FORBIDDEN",
    });
  });

  test("another seat can't delete, a delete token changes nothing, and bad input is refused", async () => {
    const chat = await full();
    const sent = await send(chat, chat.jsock, chat.joiner, chat.creator, "mine");
    const del = (data) => chat.sock.request(ChatEvents.DeleteMessage, { chatId: chat.code, ...data });
    assert.deepEqual(await del({ messageId: sent.messageId }), { ok: false, code: "FORBIDDEN" });
    assert.deepEqual(await del({ messageId: sent.messageId, deleteToken: "x".repeat(32) }), { ok: false, code: "FORBIDDEN" });
    assert.deepEqual(await del({ messageId: randomUUID() }), { ok: false, code: "FORBIDDEN" });
    assert.deepEqual(await del({ messageId: "not-a-uuid" }), { ok: false, code: "BAD_PAYLOAD" });
    assert.deepEqual(
      await chat.sock.request(ChatEvents.DeleteMessage, { chatId: "abcdefghjkmn", messageId: sent.messageId }),
      { ok: false, code: "BAD_CHAT_CONTEXT" },
    );
    assert.equal(roomTables(worker, chat.ref).message.length, 1);
  });

  test("a delete without an ack is refused through chat:error", async () => {
    const chat = await full();
    await emit(chat.sock, ChatEvents.DeleteMessage, { chatId: chat.code, messageId: randomUUID() });
    assert.deepEqual((await chat.sock.next(ChatEvents.Error)).data, { code: "FORBIDDEN" });
  });
});

describe("burn", () => {
  test("the recipient burns a view-once message: deleted and announced; a second burn is a quiet ok", async () => {
    const chat = await full();
    const sent = await send(chat, chat.jsock, chat.joiner, chat.creator, "view once", { burnAfterReading: true });
    const created = (await chat.sock.next(ChatEvents.MessageCreated)).data;
    assert.equal(created.burnAfterReading, true);
    const burn = () => chat.sock.request(ChatEvents.MessageBurn, { chatId: chat.code, messageId: sent.messageId });
    assert.deepEqual(await burn(), { ok: true });
    for (const s of [chat.sock, chat.jsock]) {
      const del = (await s.next(ChatEvents.MessageDeleted)).data;
      assert.equal(del.messageId, sent.messageId);
      assert.equal(del.requesterDeviceId, chat.creator.deviceId);
    }
    assert.equal(roomTables(worker, chat.ref).message.length, 0);
    assert.deepEqual(await burn(), { ok: true });
    await silent(chat.jsock, ChatEvents.MessageDeleted);
  });

  test("the sender can't burn, and a message that isn't view-once can't be burned", async () => {
    const chat = await full();
    const once = await send(chat, chat.jsock, chat.joiner, chat.creator, "view once", { burnAfterReading: true });
    const plain = await send(chat, chat.jsock, chat.joiner, chat.creator, "plain");
    assert.deepEqual(await chat.jsock.request(ChatEvents.MessageBurn, { chatId: chat.code, messageId: once.messageId }), { ok: true });
    assert.deepEqual(await chat.sock.request(ChatEvents.MessageBurn, { chatId: chat.code, messageId: plain.messageId }), { ok: true });
    await silent(chat.sock, ChatEvents.MessageDeleted);
    assert.equal(roomTables(worker, chat.ref).message.length, 2);
    assert.deepEqual(await chat.sock.request(ChatEvents.MessageBurn, { chatId: chat.code, messageId: "nope" }), {
      ok: false,
      code: "BAD_PAYLOAD",
    });
  });
});

describe("leave", () => {
  test("one seat leaves: the other is told, the chat stays open, and the seat is gone for good", async () => {
    const chat = await full();
    // The joiner writes first, so the creator has a session to answer on after the leave.
    await send(chat, chat.jsock, chat.joiner, chat.creator, "before leaving");
    decrypt(chat.code, chat.creator, chat.joiner, (await chat.sock.next(ChatEvents.MessageCreated)).data.body);
    assert.deepEqual(await chat.jsock.request(ChatEvents.Leave, { chatId: chat.code }), { ok: true });
    assert.deepEqual((await chat.sock.next(ChatEvents.ParticipantLeft)).data, { participantId: chat.joiner.deviceId });
    assert.equal((await chat.jsock.closed).code, 1000);
    // A leave is quiet: no offline presence for a seat that is gone.
    await silent(chat.sock, ChatEvents.Presence);
    assert.deepEqual(await hello(c.socket(chat.ref), chat.code, chat.joiner, "rejoin"), { ok: false, code: "NOT_SEATED" });
    // A left seat still counts toward two (D2).
    assert.deepEqual(await hello(c.socket(chat.ref), chat.code, newDevice(), "claim"), { ok: false, code: "CHAT_FULL" });
    const seats = roomTables(worker, chat.ref).seat;
    assert.deepEqual(seats.map((s) => [s.letter, s.state, s.secret_hash]), [["a", "active", chat.creator.seatSecretHash], ["b", "left", ""]]);
    // The one left can still write; its message is stored for the seat that left (as today).
    assert.equal((await send(chat, chat.sock, chat.creator, chat.joiner, "still here")).ok, true);
  });

  test("the last active seat leaving ends the chat for everyone: left, by the leaver", async () => {
    const chat = await full();
    await chat.jsock.request(ChatEvents.Leave, { chatId: chat.code });
    await chat.sock.next(ChatEvents.ParticipantLeft);
    assert.deepEqual(await chat.sock.request(ChatEvents.Leave, { chatId: chat.code }), { ok: true });
    assert.deepEqual((await chat.sock.next(ChatEvents.Ended)).data, { reason: "left", by: chat.creator.deviceId });
    assert.equal((await chat.sock.closed).code, 4410);
    assert.deepEqual(await endedAnswer(chat), { code: "CHAT_ENDED", reason: "left", by: chat.creator.deviceId });
  });

  test("a creator who leaves before anyone joined ends the chat", async () => {
    const chat = await openChat(c);
    assert.deepEqual(await chat.sock.request(ChatEvents.Leave, { chatId: chat.code }), { ok: true });
    assert.deepEqual((await chat.sock.next(ChatEvents.Ended)).data, { reason: "left", by: chat.creator.deviceId });
    assert.deepEqual((await c.post("/v1/chats/availability", { code: chat.code })).body, { status: "unavailable" });
  });
});

describe("panic wipe", () => {
  test("ends the chat for both seats, deletes every message and keeps only the tombstone", async () => {
    const chat = await full();
    await send(chat, chat.jsock, chat.joiner, chat.creator, "gone soon");
    assert.deepEqual(await chat.sock.request(ChatEvents.PanicWipe, { chatId: chat.code }), { ok: true });
    for (const s of [chat.sock, chat.jsock]) {
      assert.deepEqual((await s.next(ChatEvents.Ended)).data, { reason: "wiped", by: chat.creator.deviceId });
      assert.equal((await s.closed).code, 4410);
    }
    const t = roomTables(worker, chat.ref);
    assert.equal(t.message.length, 0);
    assert.equal(t.bundle.length, 0);
    assert.deepEqual(t.seat.map((s) => s.secret_hash), ["", ""]);
    assert.equal(t.chat[0].state, "ended");
    assert.equal(t.chat[0].end_reason, "wiped");
    assert.equal(t.chat[0].ended_by, "a");
    // The tombstone answers every later request.
    assert.deepEqual(await endedAnswer(chat), { code: "CHAT_ENDED", reason: "wiped", by: chat.creator.deviceId });
    assert.deepEqual((await c.post("/v1/chats/availability", { code: chat.code })).body, { status: "unavailable" });
  });
});

describe("block", () => {
  test("POST /v1/chats/block with the seat secret ends the chat: frozen, by the blocker", async () => {
    const chat = await full();
    const r = await c.post("/v1/chats/block", { code: chat.code, seatSecret: chat.joiner.seatSecret });
    assert.deepEqual(r, { status: 201, body: { ok: true } });
    for (const s of [chat.sock, chat.jsock]) {
      assert.deepEqual((await s.next(ChatEvents.Ended)).data, { reason: "frozen", by: chat.joiner.deviceId });
      assert.equal((await s.closed).code, 4410);
    }
    // As today, everything but a seat's own block is the same 403: a code alone confirms nothing.
    assert.deepEqual(await c.post("/v1/chats/block", { code: chat.code, seatSecret: chat.joiner.seatSecret }), {
      status: 403,
      body: { code: "FORBIDDEN" },
    });
  });

  test("a wrong secret and a missing chat are the same 403, and a bad body is 400", async () => {
    const chat = await full();
    const wrong = await c.post("/v1/chats/block", { code: chat.code, seatSecret: newDevice().seatSecret });
    const missing = await c.post("/v1/chats/block", { code: "0000000000zz", seatSecret: newDevice().seatSecret });
    assert.deepEqual(wrong, { status: 403, body: { code: "FORBIDDEN" } });
    assert.deepEqual(missing, wrong);
    assert.equal((await c.post("/v1/chats/block", { code: chat.code, seatSecret: "short" })).status, 400);
    assert.equal(roomTables(worker, chat.ref).chat[0].state, "open");
  });
});

describe("typing, seen and presence", () => {
  test("typing and seen are relayed to the other seat only and never stored", async () => {
    const chat = await full();
    const before = roomTables(worker, chat.ref);
    const typing = { chatId: chat.code, participantId: chat.joiner.deviceId };
    await emit(chat.jsock, ChatEvents.TypingStart, typing);
    assert.deepEqual((await chat.sock.next(ChatEvents.TypingStart)).data, typing);
    await emit(chat.jsock, ChatEvents.TypingStop, typing);
    assert.deepEqual((await chat.sock.next(ChatEvents.TypingStop)).data, typing);
    const seen = { chatId: chat.code, messageId: randomUUID(), seenAt: new Date().toISOString() };
    await emit(chat.jsock, ChatEvents.MessageSeen, seen);
    assert.deepEqual((await chat.sock.next(ChatEvents.MessageSeen)).data, seen);
    await silent(chat.jsock, ChatEvents.TypingStart);
    const afterRelay = roomTables(worker, chat.ref);
    afterRelay.chat[0].units = before.chat[0].units;
    assert.deepEqual(afterRelay, before);
  });

  test("typing for another participant, or a bad seen, is BAD_PAYLOAD", async () => {
    const chat = await full();
    await emit(chat.jsock, ChatEvents.TypingStart, { chatId: chat.code, participantId: chat.creator.deviceId });
    assert.deepEqual((await chat.jsock.next(ChatEvents.Error)).data, { code: "BAD_PAYLOAD" });
    await emit(chat.jsock, ChatEvents.MessageSeen, { chatId: chat.code, messageId: randomUUID(), seenAt: "yesterday" });
    assert.deepEqual((await chat.jsock.next(ChatEvents.Error)).data, { code: "BAD_PAYLOAD" });
    await silent(chat.sock, ChatEvents.TypingStart);
  });

  test("presence goes offline when a seat's last socket closes and online when it comes back", async () => {
    const chat = await full();
    await chat.jsock.close();
    assert.deepEqual((await chat.sock.next(ChatEvents.Presence)).data, { participantId: chat.joiner.deviceId, online: false });
    const back = c.socket(chat.ref);
    const ack = await hello(back, chat.code, chat.joiner, "rejoin");
    assert.equal(ack.roster.find((p) => p.participantId === chat.creator.deviceId).online, true);
    assert.deepEqual((await chat.sock.next(ChatEvents.Presence)).data, { participantId: chat.joiner.deviceId, online: true });
  });
});

describe("session grace (real alarm)", () => {
  test("a session chat with nobody connected ends after the grace: absent, no by", async () => {
    const chat = await full("session");
    await chat.sock.close();
    await chat.jsock.close();
    await sleep(GRACE_SEC * 1000 + 2500);
    const late = c.socket(chat.ref);
    assert.deepEqual((await late.next(ChatEvents.Error)).data, { code: "CHAT_ENDED", reason: "absent" });
    assert.equal((await late.closed).code, 4410);
    assert.equal(roomTables(worker, chat.ref).message.length, 0);
  });

  test("a hello inside the grace keeps the chat", async () => {
    const chat = await full("session");
    await chat.sock.close();
    await chat.jsock.close();
    const back = c.socket(chat.ref);
    assert.equal((await hello(back, chat.code, chat.creator, "rejoin")).ok, true);
    await sleep(GRACE_SEC * 1000 + 2500);
    assert.equal(roomTables(worker, chat.ref).chat[0].state, "open");
  });

  test("a session chat nobody ever connects to ends after the grace", async () => {
    const creator = newDevice();
    const { code } = (await createChat(c, creator, "session")).body;
    await sleep(GRACE_SEC * 1000 + 2500);
    const t = roomTables(worker, await roomRef(code));
    assert.equal(t.chat[0].state, "ended");
    assert.equal(t.chat[0].end_reason, "absent");
  });

  test("a timed chat has no grace", async () => {
    const chat = await full("1h");
    await chat.sock.close();
    await chat.jsock.close();
    await sleep(GRACE_SEC * 1000 + 2500);
    assert.equal(roomTables(worker, chat.ref).chat[0].state, "open");
  });
});

describe("expiry, the 24 h end and the purge", () => {
  test("an expired message is hidden at once and deleted by the sweep, silently", async () => {
    const chat = await full("1h");
    const sent = await send(chat, chat.jsock, chat.joiner, chat.creator, "an hour");
    await chat.sock.next(ChatEvents.MessageCreated);
    const expiresAt = Date.parse(sent.expiresAt);
    const { alarmAt } = await state(chat);
    assert.ok(alarmAt >= expiresAt && alarmAt <= expiresAt + 3_600_000, `alarm ${alarmAt} vs expiry ${expiresAt}`);
    await clockTo(chat, expiresAt + 1000);
    const ack = await hello(c.socket(chat.ref), chat.code, chat.creator, "rejoin");
    assert.deepEqual(ack.sync.ids, []);
    assert.equal(roomTables(worker, chat.ref).message.length, 1);
    await clockTo(chat, alarmAt + 1000);
    await runAlarm(chat);
    assert.equal(roomTables(worker, chat.ref).message.length, 0);
    await silent(chat.jsock, ChatEvents.MessageDeleted);
    assert.equal(roomTables(worker, chat.ref).chat[0].state, "open");
  });

  test("the alarm ends the chat at chatEndsAt (expired), keeps the tombstone a day, then purges everything", async () => {
    const chat = await full();
    await send(chat, chat.jsock, chat.joiner, chat.creator, "a day");
    assert.equal((await state(chat)).alarmAt, chat.chatEndsAt);
    await clockTo(chat, chat.chatEndsAt + 1);
    await runAlarm(chat);
    for (const s of [chat.sock, chat.jsock]) {
      assert.deepEqual((await s.next(ChatEvents.Ended)).data, { reason: "expired" });
      assert.equal((await s.closed).code, 4410);
    }
    const t = roomTables(worker, chat.ref);
    assert.equal(t.chat[0].end_reason, "expired");
    assert.equal(t.message.length, 0);
    assert.equal((await state(chat)).alarmAt, chat.chatEndsAt + DAY);
    assert.deepEqual(await endedAnswer(chat), { code: "CHAT_ENDED", reason: "expired" });

    await clockTo(chat, chat.chatEndsAt + DAY + 1);
    await runAlarm(chat);
    assert.deepEqual(roomTables(worker, chat.ref) ?? {}, {});
    assert.deepEqual((await c.post("/v1/chats/availability", { code: chat.code })).body, { status: "not_found" });
    const gone = c.socket(chat.ref);
    assert.deepEqual((await gone.next(ChatEvents.Error)).data, { code: "CHAT_NOT_FOUND" });
    assert.equal((await gone.closed).code, 4404);
  });

  test("past chatEndsAt the chat is ended even before its alarm runs", async () => {
    const chat = await full();
    await clockTo(chat, chat.chatEndsAt + 1);
    assert.deepEqual(await endedAnswer(chat), { code: "CHAT_ENDED", reason: "expired" });
    assert.equal(roomTables(worker, chat.ref).chat[0].state, "ended");
  });

  test("an ended chat's only alarm is its purge", async () => {
    const chat = await full("1h");
    await send(chat, chat.jsock, chat.joiner, chat.creator, "x");
    await chat.sock.request(ChatEvents.PanicWipe, { chatId: chat.code });
    assert.equal((await state(chat)).alarmAt, chat.chatEndsAt + DAY);
  });

  // Review round 1 (red team): relays didn't settle the chat, and a socket whose hello ended it
  // stayed open with its frames unbilled.
  test("past chatEndsAt, typing is refused and ends the chat instead of reaching the peer", async () => {
    const chat = await full();
    await clockTo(chat, chat.chatEndsAt + 1000);
    await emit(chat.jsock, ChatEvents.TypingStart, { chatId: chat.code, participantId: chat.joiner.deviceId });
    assert.deepEqual((await chat.sock.next(ChatEvents.Ended)).data, { reason: "expired" });
    assert.equal(chat.sock.events.some((e) => e.ev === ChatEvents.TypingStart), false);
  });

  test("a socket whose hello finds the chat ended is answered, then closed with 4410", async () => {
    const chat = await openChat(c);
    const s = c.socket(chat.ref);
    await s.open;
    await clockTo(chat, chat.chatEndsAt + 1000);
    assert.deepEqual(await hello(s, chat.code, newDevice()), { ok: false, code: "CHAT_ENDED", reason: "expired" });
    assert.equal((await s.closed).code, 4410);
  });
});

describe("budget", () => {
  test("people who aren't seated can't spend the chat's budget past 55 units, and can't end it", async () => {
    const chat = await full();
    const start = roomTables(worker, chat.ref).chat[0].outsider_units;
    // A socket's upgrade is outsider work; so is its hello, the first frame, until a seat is proven.
    const bare = c.socket(chat.ref);
    await bare.open;
    assert.equal(roomTables(worker, chat.ref).chat[0].outsider_units, start + 1);
    // A full chat's lookup is free (review W2): it can't spend the pool.
    await c.post("/v1/chats/availability", { code: chat.code });
    assert.equal(roomTables(worker, chat.ref).chat[0].outsider_units, start + 1);
    for (let i = 0; i < 80; i++) await c.post("/v1/chats/block", { code: chat.code, seatSecret: newDevice().seatSecret });
    const row = roomTables(worker, chat.ref).chat[0];
    assert.equal(row.state, "open");
    assert.equal(row.outsider_units, 55);
    // Once the pool is spent, that socket's hello is refused and the socket closed; the chat goes on.
    bare.request(ChatEvents.ClientHello, {}).catch(() => {});
    assert.deepEqual((await bare.next(ChatEvents.Error)).data, { code: "RATE_LIMITED" });
    assert.equal((await bare.closed).code, 1008);
    // Past the pool, an upgrade is refused and closed, a wrong block is still 403, and the chat goes on.
    const late = c.socket(chat.ref);
    assert.deepEqual((await late.next(ChatEvents.Error)).data, { code: "RATE_LIMITED" });
    assert.equal((await late.closed).code, 1008);
    assert.equal((await c.post("/v1/chats/block", { code: chat.code, seatSecret: newDevice().seatSecret })).status, 403);
    assert.equal(roomTables(worker, chat.ref).chat[0].outsider_units, 55);
    assert.equal((await send(chat, chat.jsock, chat.joiner, chat.creator, "still open")).ok, true);
    // A seat that proves itself at the upgrade still gets back in, paid from the chat's budget (W2).
    const units = roomTables(worker, chat.ref).chat[0].units;
    const back = c.socket(chat.ref, {}, ["brnr.v1", `brnr.seat.${chat.creator.seatSecret}`]);
    assert.equal((await hello(back, chat.code, chat.creator, "rejoin")).ok, true);
    assert.equal(roomTables(worker, chat.ref).chat[0].outsider_units, 55);
    assert.equal(roomTables(worker, chat.ref).chat[0].units, units + 2);
    // A wrong proof is a stranger's socket.
    const fake = c.socket(chat.ref, {}, ["brnr.v1", `brnr.seat.${newDevice().seatSecret}`]);
    assert.deepEqual((await fake.next(ChatEvents.Error)).data, { code: "RATE_LIMITED" });
    assert.equal((await fake.closed).code, 1008);
    // A seat's own block is paid from the chat's budget, so it still works.
    assert.equal((await c.post("/v1/chats/block", { code: chat.code, seatSecret: chat.creator.seatSecret })).status, 201);
  });

  test("seated traffic that spends the budget ends the chat with reason limit, inside 397 units", async () => {
    const chat = await full();
    const typing = JSON.stringify({ ev: ChatEvents.TypingStart, data: { chatId: chat.code, participantId: chat.joiner.deviceId } });
    // Every 20th frame costs a unit: about 7,800 frames spend what's left. Bounded by time, not
    // frames sent: under load the sender runs ahead of the room, and frames it queued still count.
    const deadline = Date.now() + 120_000;
    while (roomTables(worker, chat.ref).chat[0].state === "open") {
      assert.ok(Date.now() < deadline, "the budget never ran out");
      for (let i = 0; i < 400; i++) await chat.jsock.raw(typing);
      await sleep(50);
    }
    for (const s of [chat.sock, chat.jsock]) {
      assert.deepEqual((await s.next(ChatEvents.Ended)).data, { reason: "limit" });
      assert.equal((await s.closed).code, 4410);
    }
    const units = roomTables(worker, chat.ref).chat[0].units;
    assert.ok(units <= 397, `units ${units}`);
    assert.ok(units >= 396, `units ${units}`);
  });
});

describe("caps", () => {
  test("500 live messages: the next send is CHAT_STORAGE_FULL until a delete makes room", async () => {
    const chat = await full();
    const ids = [];
    for (let i = 0; i < 500; i += 50) {
      const acks = await Promise.all(Array.from({ length: 50 }, (_, j) => send(chat, chat.jsock, chat.joiner, chat.creator, `n${i + j}`)));
      for (const a of acks) {
        assert.equal(a.ok, true, JSON.stringify(a));
        ids.push(a.messageId);
      }
    }
    assert.deepEqual(await send(chat, chat.jsock, chat.joiner, chat.creator, "one too many"), { ok: false, code: "CHAT_STORAGE_FULL" });
    await chat.jsock.request(ChatEvents.DeleteMessage, { chatId: chat.code, messageId: ids[0] });
    assert.equal((await send(chat, chat.jsock, chat.joiner, chat.creator, "room again")).ok, true);
    const sync = (await hello(c.socket(chat.ref), chat.code, chat.creator, "rejoin")).sync;
    assert.equal(sync.ids.length, 500);
    assert.equal(sync.messages.length, 200);
  });

  test("2 MiB of bodies: the next send is CHAT_STORAGE_FULL, and a full chat still syncs in one frame", async () => {
    const chat = await full();
    // The largest plaintext whose MessageV3 stays under the 16 KiB body cap.
    let text = "";
    // brnr-e2ee caps a plaintext at 8,192 bytes.
    for (const size of [8_192, 8_000, 7_000, 6_000]) {
      const body = encrypt(chat.code, chat.joiner, chat.creator, "y".repeat(size), chat);
      if (Buffer.byteLength(body) <= 16_384) {
        text = "y".repeat(size);
        break;
      }
    }
    assert.ok(text, "no plaintext fits the body cap");
    let stored = 0;
    for (;;) {
      const body = encrypt(chat.code, chat.joiner, chat.creator, text, chat);
      const ack = await chat.jsock.request(ChatEvents.SendMessage, { chatId: chat.code, bodyType: "e2ee", body, clientMessageId: randomUUID() });
      if (!ack.ok) {
        assert.deepEqual(ack, { ok: false, code: "CHAT_STORAGE_FULL" });
        break;
      }
      stored++;
      assert.ok(stored < 500, "the byte cap never applied");
    }
    // The cap counts what the room stores: bodies without ad.conversationId.
    const rows = roomTables(worker, chat.ref).message;
    assert.equal(rows.length, stored);
    const bytes = rows.reduce((n, r) => n + Buffer.byteLength(r.body), 0);
    assert.ok(bytes <= 2 * 1024 * 1024, `stored ${bytes} bytes`);
    assert.ok(bytes > 2 * 1024 * 1024 - 16_384, `stopped early at ${bytes} bytes`);
    const ack = await hello(c.socket(chat.ref), chat.code, chat.creator, "rejoin", {}, 20_000);
    assert.equal(ack.ok, true);
    assert.equal(ack.sync.ids.length, stored);
    assert.equal(ack.sync.messages.length, Math.min(stored, 200));
  });
});

describe("refusals keep today's codes", () => {
  test("frames before a hello are NOT_READY, and set_nickname is refused (nicknames are E2EE now)", async () => {
    const chat = await full();
    // From S3, a frame before the hello also closes its socket, so each gets a fresh one.
    for (const ev of [ChatEvents.DeleteMessage, ChatEvents.MessageBurn, ChatEvents.Leave, ChatEvents.PanicWipe]) {
      const bare = c.socket(chat.ref);
      assert.deepEqual(await bare.request(ev, { chatId: chat.code, messageId: randomUUID() }), { ok: false, code: "NOT_READY" }, ev);
      assert.equal((await bare.closed).code, 1008, ev);
    }
    assert.deepEqual(
      await chat.sock.request(ChatEvents.SetNickname, { chatId: chat.code, participantId: chat.creator.deviceId, nickname: "x" }),
      { ok: false, code: "BAD_PAYLOAD" },
    );
  });
});

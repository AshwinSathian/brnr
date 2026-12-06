// C7 (docs/plans/cf-backend/PLAN.md, S3): what a chat costs, measured by the room's test-only
// metrics hook (TEST_HOOKS with TEST_METRICS "on"; scripts/guards.mjs keeps both out of the
// production config). Cloudflare bills a Durable Object
// for each fetch and alarm, and for every 20 incoming socket messages; the room's stored `units`
// must never count less than that, and never pass its budget. The per-IP and per-socket limits
// are off (the harness default), as C6 tests them; this suite measures the budget alone.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { ChatEvents, client, decrypt, hello, joinChat, openChat, roomHook, roomRef, roomTables, send, startWorker } from "./harness.mjs";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
let worker;
/** Case 2's Worker, with the per-IP and per-socket limits on. */
let limited;
let c;
let stranger;

before(async () => {
  [worker, limited] = await Promise.all([
    startWorker({ vars: { TEST_METRICS: "on" } }),
    startWorker({ vars: { TEST_METRICS: "on", TEST_LIMITS: "on" } }),
  ]);
  c = client(worker);
  stranger = client(worker, { ip: "203.0.113.66" });
});

after(async () => {
  for (const w of [worker, limited]) {
    await w?.stop();
    w?.cleanup();
  }
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** `total` spread over `slots` as evenly as whole numbers allow; slot `i`'s share. */
const share = (total, slots, i) => Math.floor((total * (i + 1)) / slots) - Math.floor((total * i) / slots);
const row = (chat) => roomTables(worker, chat.ref).chat[0];
const metrics = (chat) => roomHook(worker, chat.code, "metrics");
/** What Cloudflare bills this room: each fetch and alarm, and socket messages at 20 to one. */
const billed = (m) => m.fetch + m.alarm + Math.ceil(m.ws / 20);

/**
 * Moves the room's clock by `ms` and runs every alarm that has come due, as the runtime would. The
 * hook reports the alarm in room time under the clock it was set with, so it is read before the move.
 */
async function advance(chat, ms, w = worker) {
  let { alarmAt } = await roomHook(w, chat.code, "state");
  chat.offset = (chat.offset ?? 0) + ms;
  let state = { ...(await roomHook(w, chat.code, "clock", { offsetMs: chat.offset })), alarmAt };
  while (state.alarmAt !== null && state.alarmAt <= state.now) {
    await roomHook(w, chat.code, "alarm");
    state = await roomHook(w, chat.code, "state");
  }
}

const quota = (op, data = {}) =>
  fetch(`${worker.base}/__test/quota`, {
    method: "POST",
    headers: { "content-type": "application/json", "cf-connecting-ip": "198.51.100.250" },
    body: JSON.stringify({ op, ...data }),
  }).then((r) => r.json());

/** A seat's traffic for one hour: pings every 60 s, typing and seen frames, then its messages. */
async function hourOf(chat, sock, from, to, { pings, frames, messages }) {
  for (let i = 0; i < pings; i++) await sock.raw("ping");
  for (let i = 0; i < frames; i++) {
    const data =
      i % 2
        ? { chatId: chat.code, participantId: from.deviceId }
        : { chatId: chat.code, messageId: randomUUID(), seenAt: new Date().toISOString() };
    await sock.raw(JSON.stringify({ ev: i % 2 ? ChatEvents.TypingStart : ChatEvents.MessageSeen, data }));
  }
  // The acks also tell us every frame before them was handled: a socket's frames run in order.
  for (let i = 0; i < messages; i++) {
    const ack = await send(chat, sock, from, to, `h${i}`);
    assert.equal(ack.ok, true, JSON.stringify(ack));
  }
}

test("case 1: a heavy chat runs its full 24 h across midnight UTC and ends expired, inside its budget", async (t) => {
  // The day turns over 30 minutes in: the cap's count resets, and this chat doesn't notice.
  const { now } = await quota("state");
  const midnight = Math.ceil(now / DAY) * DAY;
  await quota("clock", { offsetMs: midnight - 30 * 60_000 - Date.now() });

  const chat = await openChat(c, "1h");
  // The joiner looks the chat up first, as the web app does.
  assert.equal((await c.post("/v1/chats/availability", { code: chat.code })).body.status, "waiting");
  await joinChat(c, chat);
  // The joiner's first message founds the session; the creator reads it before writing back (brnr-e2ee).
  assert.equal((await send(chat, chat.jsock, chat.joiner, chat.creator, "hello")).ok, true);
  decrypt(chat.code, chat.creator, chat.joiner, (await chat.sock.next(ChatEvents.MessageCreated)).data.body);
  const seats = [
    { sock: chat.jsock, self: chat.joiner, other: chat.creator },
    { sock: chat.sock, self: chat.creator, other: chat.joiner },
  ];
  let reconnects = 0;
  let lookups = 0;
  let lastUnits = row(chat).units;

  // Hour h runs from h to h + 1 after the create; the clock moves at each hour's start.
  for (let h = 0; h < 24; h++) {
    if (h > 0) await advance(chat, HOUR);
    for (const [s, seat] of seats.entries()) {
      const slot = h * 2 + s;
      await hourOf(chat, seat.sock, seat.self, seat.other, {
        pings: 60,
        frames: share(2500, 48, slot),
        messages: share(499, 48, slot),
      });
    }
    // 20 reconnects, alternating seats: a new socket says hello, the room closes the old one.
    if (h >= 2 && h < 22) {
      const seat = seats[reconnects % 2];
      const sock = c.socket(chat.ref);
      assert.equal((await hello(sock, chat.code, seat.self, "rejoin")).ok, true);
      await seat.sock.closed;
      seat.sock = sock;
      reconnects++;
    }
    // A stranger who has the code looks it up; a full chat answers for free (review W2).
    if (h >= 1 && h <= 10) {
      await stranger.post("/v1/chats/availability", { code: chat.code });
      lookups++;
    }
    if (h === 0) {
      await quota("clock", { offsetMs: midnight + 60_000 - Date.now() });
      assert.equal((await openChat(c)).code.length, 12, "a create after midnight UTC");
    }
    const units = row(chat).units;
    assert.ok(units >= lastUnits, `units went down: ${lastUnits} to ${units}`);
    lastUnits = units;
    assert.equal(row(chat).state, "open", `hour ${h}: ${row(chat).end_reason}`);
  }
  assert.equal(reconnects, 20);
  assert.equal(lookups, 10);
  await advance(chat, chat.chatEndsAt - (Date.now() + chat.offset) + 1000);

  const end = row(chat);
  assert.equal(end.state, "ended");
  assert.equal(end.end_reason, "expired");
  assert.ok(end.units <= 397, `stored units ${end.units}`);
  // 22 upgrades and their 22 hellos and the joiner's lookup. The stranger's 10 lookups find the
  // chat full, which costs nothing (review W2). These reconnects offer no seat proof; the app's do,
  // and pay from the chat's budget instead.
  assert.equal(end.outsider_units, 45);
  const m = await metrics(chat);
  t.diagnostic(`heavy chat: stored ${end.units} units, billed ${billed(m)}, ${JSON.stringify(m)}`);
  assert.ok(billed(m) <= end.units, `billed ${billed(m)} > stored ${end.units}: ${JSON.stringify(m)}`);
  // The Costs decision's estimate: about 2M rows written a month for 1,200 capped chats.
  assert.ok(m.rowsWritten <= 1700, `rows written ${m.rowsWritten}`);
  assert.ok(m.databaseSize > 0 && m.databaseSize <= 3 * 1024 * 1024, `database ${m.databaseSize} bytes`);

  // On to the purge: what was billed over the whole life, every alarm included, stays inside 400.
  await advance(chat, DAY);
  assert.equal(roomTables(worker, chat.ref), null);
  const last = await metrics(chat);
  assert.ok(billed(last) <= 400, `billed ${billed(last)}: ${JSON.stringify(last)}`);
});

/** A request on a socket the room may close at any moment: a close is an answer too. */
function ask(sock, ev, data) {
  const closed = sock.closed.then((e) => ({ closed: true, code: e.code }));
  return Promise.race([sock.request(ev, data, 10_000).catch(() => closed), closed]);
}

test("case 2: a flood past the budget ends the chat with limit at the frame it can't pay for, which is never delivered, and the bill stays inside 400", async (t) => {
  // Limits on, as in production, and the joiner keeps inside them: each minute three rounds of a
  // burn (acked, so the client is never more than 20 frames ahead of the room, as a client that
  // stops at the close would be) and 19 seen frames. Its hello was frame 1, so frame 21 + 20k is
  // the one charged, and it is always a seen frame the room would relay.
  const w = limited;
  const lc = client(w, { ip: "203.0.113.67" });
  const chat = await joinChat(lc, await openChat(lc));
  const start = roomTables(w, chat.ref).chat[0].units;
  const seenAt = []; // seenAt[f]: the messageId of the seen frame that was this socket's frame f
  let f = 1;
  const delivered = [];
  const reader = (async () => {
    for (;;) {
      const ev = await chat.sock.next((x) => x.ev === ChatEvents.MessageSeen || x.ev === ChatEvents.Ended, 60_000);
      if (ev.ev === ChatEvents.Ended) return ev.data;
      delivered.push(ev.data.messageId);
    }
  })();
  let ended = false;
  for (let minute = 0; !ended; minute++) {
    assert.ok(minute < 200, "the budget never ran out");
    for (let round = 0; round < 3 && !ended; round++) {
      f++;
      const ack = await ask(chat.jsock, ChatEvents.MessageBurn, { chatId: chat.code, messageId: randomUUID() });
      ended = ack.closed === true || ack.code === "CHAT_ENDED";
      if (ended) break;
      assert.deepEqual(ack, { ok: true });
      for (let i = 0; i < 19; i++) {
        const data = { chatId: chat.code, messageId: randomUUID(), seenAt: new Date().toISOString() };
        seenAt[++f] = data.messageId;
        await chat.jsock.raw(JSON.stringify({ ev: ChatEvents.MessageSeen, data })).catch(() => {});
      }
    }
    if (!ended) await advance(chat, 61_000, w);
  }
  assert.deepEqual(await reader, { reason: "limit" });
  const end = roomTables(w, chat.ref).chat[0];
  assert.equal(end.end_reason, "limit");
  assert.equal(end.units, 397);
  // Every unit the joiner paid was one charged frame, so the frame that couldn't pay is the next one.
  const refused = 21 + 20 * (end.units - start);
  assert.ok(seenAt[refused], `frame ${refused} is a seen frame`);
  // Exactly the seen frames before it reached the creator, in order; it and everything after didn't.
  const before = seenAt.filter((id, i) => id && i < refused);
  assert.deepEqual(delivered, before);

  await advance(chat, chat.chatEndsAt - (Date.now() + chat.offset) + DAY + 1000, w);
  assert.equal(roomTables(w, chat.ref), null);
  const m = await roomHook(w, chat.code, "metrics");
  t.diagnostic(`flood: stored ${end.units} units, billed ${billed(m)}, ${delivered.length} relayed, ${JSON.stringify(m)}`);
  assert.ok(billed(m) <= 400, `billed ${billed(m)}: ${JSON.stringify(m)}`);
});

test("case 3: the room hibernates between frames, starts again from storage, and the count never goes down", async () => {
  const chat = await joinChat(c, await openChat(c));
  const boots = (await metrics(chat)).boots;
  let last = row(chat).units;
  for (let i = 0; i < 3; i++) {
    // About 10 s idle lets the runtime hibernate the room and drop its memory.
    await sleep(11_500);
    for (let j = 0; j < 21; j++) await chat.jsock.raw("ping");
    assert.equal((await send(chat, chat.jsock, chat.joiner, chat.creator, `after sleep ${i}`)).ok, true);
    const units = row(chat).units;
    assert.ok(units > last, `units ${last} to ${units}`);
    last = units;
  }
  const m = await metrics(chat);
  assert.ok(m.boots >= boots + 3, `constructor ran ${m.boots - boots} times across 3 sleeps`);
  await advance(chat, chat.chatEndsAt - Date.now() + 1000);
  assert.equal(row(chat).end_reason, "expired");
  assert.ok(billed(await metrics(chat)) <= row(chat).units);
});

test("case 4: a socket to an ended or missing chat sees 4410 or 4404, as a browser would, and costs nothing", async () => {
  const chat = await joinChat(c, await openChat(c));
  await chat.sock.request(ChatEvents.PanicWipe, { chatId: chat.code });
  const units = row(chat).units;
  const ended = c.socket(chat.ref);
  assert.equal((await ended.closed).code, 4410);
  const missing = c.socket(await roomRef("0000000000yy"));
  assert.equal((await missing.closed).code, 4404);
  // The reconnect landed in a tombstone: nothing charged, nothing written.
  assert.equal(row(chat).units, units);
});

// C5 (docs/plans/cf-backend/PLAN.md, S2): seeded random operations from three clients on one chat.
// After every step it checks four rules against the room's own storage and the clients' replies:
//   1. no chat ever has more than two claimed seats;
//   2. sync never returns a message past its expiresAt;
//   3. once the chat has ended, every operation gets CHAT_ENDED;
//   4. after the final alarm, the object's storage is empty.
// A failing seed prints its number and its operation log, so it can be replayed.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import {
  ChatEvents,
  client,
  createChat,
  encrypt,
  founding,
  newDevice,
  roomHook,
  roomRef,
  roomTables,
  startWorker,
} from "./harness.mjs";

const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8];
const STEPS = 45;
const DAY = 86_400_000;
let worker;
let c;

before(async () => {
  worker = await startWorker({ vars: { TEST_HOOKS: "1", SESSION_GRACE_SEC: "600" } });
  c = client(worker);
});

after(async () => {
  await worker?.stop();
  worker?.cleanup();
});

/** mulberry32: a small seeded PRNG, so a failing run can be replayed exactly. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A request on a socket the room may close at any moment: a close is an answer too. */
async function request(sock, ev, data) {
  if (sock.dead) return { closed: true };
  const closed = sock.closed.then((e) => ({ closed: true, code: e.code }));
  return Promise.race([sock.request(ev, data, 4000).catch(() => closed), closed]);
}

function liveSocket(ref) {
  const sock = c.socket(ref);
  sock.closed.then(() => (sock.dead = true));
  return sock;
}

async function runSeed(seed) {
  const rand = rng(seed);
  const pick = (xs) => xs[Math.floor(rand() * xs.length)];
  const ttl = pick(["1h", "4h", "24h", "session"]);
  const log = [`seed ${seed}, ttl ${ttl}`];
  const creator = newDevice();
  const { code, chatEndsAt } = (await createChat(c, creator, ttl)).body;
  const ref = await roomRef(code);
  const chat = { code, ...founding(code, creator) };
  const devices = [creator, newDevice(), newDevice()];
  const sockets = [null, null, null];
  const seated = new Set();
  const messages = [];
  let offset = 0;
  let ended = false;

  const roomNow = () => Date.now() + offset;
  const tables = () => roomTables(worker, ref);
  const isEnded = () => tables()?.chat?.[0]?.state === "ended";

  /**
   * Rule 3: an ended chat answers every operation with CHAT_ENDED. The 4410 close is awaited once
   * per seed: locally, TCP stays open ~10 s after a close sent from the upgrade (S3, C7 case 4).
   */
  let closeChecked = false;
  async function checkEndedAnswers(i) {
    const d = devices[i];
    const sock = liveSocket(ref);
    const ev = await sock.next(ChatEvents.Error, 4000);
    assert.equal(ev.data.code, "CHAT_ENDED", `upgrade after end: ${JSON.stringify(ev.data)}`);
    if (!closeChecked) {
      assert.equal((await sock.closed).code, 4410);
      closeChecked = true;
    }
    const block = await c.post("/v1/chats/block", { code, seatSecret: d.seatSecret });
    // Block hides why it refuses (as today): an ended chat is the same 403 as a wrong secret.
    assert.deepEqual(block, { status: 403, body: { code: "FORBIDDEN" } });
    assert.deepEqual((await c.post("/v1/chats/availability", { code })).body, { status: "unavailable" });
  }

  const ops = {
    async hello(i) {
      sockets[i]?.close();
      const sock = liveSocket(ref);
      sockets[i] = sock;
      const t0 = roomNow();
      const ack = await request(sock, ChatEvents.ClientHello, {
        chatId: code,
        intent: pick(["claim", "rejoin"]),
        seatSecret: devices[i].seatSecret,
        e2eeDevice: { deviceId: devices[i].deviceId, boxPk: devices[i].identity.boxPk },
        e2eeProtocol: 3,
      });
      if (ack.ok) {
        seated.add(i);
        // Rule 2.
        for (const m of ack.sync.messages) assert.ok(Date.parse(m.expiresAt) > t0, `sync returned ${m.expiresAt} at ${new Date(t0).toISOString()}`);
        if (i === 0 && ack.roster.length === 1)
          await request(sock, ChatEvents.PrekeyBundlePublish, { v: 3, chatId: code, participantId: creator.deviceId, bundle: chat.bundle });
      }
      return ack;
    },
    async send(i) {
      const sock = sockets[i];
      if (!sock || !seated.has(i)) return "skip";
      const other = [...seated].find((j) => j !== i);
      const to = other === undefined ? devices[(i + 1) % 3] : devices[other];
      let body;
      try {
        body = encrypt(code, devices[i], to, `m${messages.length}`, chat);
      } catch {
        return "skip: no session for this pair";
      }
      const ack = await request(sock, ChatEvents.SendMessage, {
        chatId: code,
        bodyType: "e2ee",
        body,
        clientMessageId: randomUUID(),
        burnAfterReading: rand() < 0.3,
      });
      if (ack.ok) messages.push(ack.messageId);
      return ack;
    },
    async delete(i) {
      if (!sockets[i] || !messages.length) return "skip";
      return request(sockets[i], ChatEvents.DeleteMessage, { chatId: code, messageId: pick(messages) });
    },
    async burn(i) {
      if (!sockets[i] || !messages.length) return "skip";
      return request(sockets[i], ChatEvents.MessageBurn, { chatId: code, messageId: pick(messages) });
    },
    async typing(i) {
      if (!sockets[i] || sockets[i].dead) return "skip";
      await sockets[i].raw(JSON.stringify({ ev: ChatEvents.TypingStart, data: { chatId: code, participantId: devices[i].deviceId } }));
      return "sent";
    },
    async close(i) {
      if (!sockets[i]) return "skip";
      await sockets[i].close();
      sockets[i] = null;
      return "closed";
    },
    async leave(i) {
      if (!sockets[i] || rand() < 0.6) return "skip";
      return request(sockets[i], ChatEvents.Leave, { chatId: code });
    },
    async wipe(i) {
      if (!sockets[i] || rand() < 0.8) return "skip";
      return request(sockets[i], ChatEvents.PanicWipe, { chatId: code });
    },
    async block(i) {
      if (rand() < 0.8) return "skip";
      return (await c.post("/v1/chats/block", { code, seatSecret: devices[i].seatSecret })).status;
    },
    async time() {
      const step = pick([60_000, 15 * 60_000, 3_600_000, 4 * 3_600_000, 11 * 3_600_000]);
      offset += step;
      await roomHook(worker, code, "clock", { offsetMs: offset });
      await roomHook(worker, code, "alarm");
      return `+${step / 60_000} min`;
    },
    async lookup() {
      return (await c.post("/v1/chats/availability", { code })).body;
    },
  };
  const weights = [
    ["hello", 5], ["send", 8], ["delete", 2], ["burn", 2], ["typing", 2], ["close", 2],
    ["leave", 1], ["wipe", 1], ["block", 1], ["time", 2], ["lookup", 1],
  ];
  const bag = weights.flatMap(([op, w]) => Array(w).fill(op));

  try {
    for (let step = 0; step < STEPS; step++) {
      const op = pick(bag);
      const i = Math.floor(rand() * 3);
      const result = await ops[op](i);
      log.push(`${step}: ${op}(${i}) -> ${JSON.stringify(result)?.slice(0, 160)}`);
      const t = tables();
      // Rule 1.
      if (t?.seat) assert.ok(t.seat.length <= 2, `${t.seat.length} seats`);
      assert.ok(seated.size <= 2 || !t?.seat, `three clients were seated: ${[...seated]}`);
      if (ended) assert.ok(isEnded() || t === null || Object.keys(t).length === 0, "an ended chat reopened");
      if (!ended && isEnded()) {
        ended = true;
        log.push(`   ended: ${t.chat[0].end_reason}`);
      }
      if (ended && t && Object.keys(t).length) await checkEndedAnswers(i);
    }
    // Rule 4: run the clock past the purge; at most two alarms (end, then purge) remain.
    offset = chatEndsAt + DAY + 1000 - Date.now();
    await roomHook(worker, code, "clock", { offsetMs: offset });
    await roomHook(worker, code, "alarm");
    await roomHook(worker, code, "alarm").catch(() => null);
    const t = tables();
    assert.ok(t === null || Object.keys(t).length === 0, `storage left after the purge: ${JSON.stringify(t)?.slice(0, 300)}`);
    for (const s of sockets) s?.close();
  } catch (err) {
    err.message = `${err.message}\n${log.join("\n")}`;
    throw err;
  }
}

for (const seed of SEEDS) test(`seed ${seed}`, () => runSeed(seed));

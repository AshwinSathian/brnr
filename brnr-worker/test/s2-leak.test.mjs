// C21 (docs/plans/cf-backend/PLAN.md, S2): C2's leak search, run after the deletes, the end and the
// purge, which are when deleted rows, free pages and the WAL could hold what a live chat doesn't.
// Needles: message plaintext, the nickname, both raw seat secrets, the invite psk, the chat code,
// the client IP and report text, each searched as UTF-8, hex and base64/base64url at every offset.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { ChatEvents, client, decrypt, joinChat, openChat, roomHook, roomTables, search, send, startWorker } from "./harness.mjs";

const DAY = 86_400_000;
const tag = () => randomBytes(6).toString("hex");
let worker;
/** Every chat's needles, for the search after the runtime stops. */
const allNeedles = {};

before(async () => {
  worker = await startWorker({ vars: { TEST_HOOKS: "1" } });
});

after(async () => {
  await worker?.stop();
  worker?.cleanup();
});

for (const ending of ["wipe", "block", "leave", "expiry"]) {
  test(`no planted secret survives a chat that ends by ${ending}, its purge, or the runtime stopping`, async () => {
    const ip = "203.0.113.77";
    const c = client(worker, { ip });
    const chat = await joinChat(c, await openChat(c, ending === "expiry" ? "1h" : "24h"));
    const needles = {
      code: chat.code,
      ip,
      creatorSeatSecret: chat.creator.seatSecret,
      joinerSeatSecret: chat.joiner.seatSecret,
      invitePsk: chat.invite.psk,
      plaintext: `plaintext-needle-${tag()}`,
      nickname: `Nickname${tag()}`,
      reportText: `report-needle-${tag()}`,
    };
    for (const [k, v] of Object.entries(needles)) allNeedles[`${ending}.${k}`] = v;
    const texts = [
      needles.plaintext,
      JSON.stringify({ control: "nickname", nickname: needles.nickname }),
      `the psk is ${needles.invitePsk}`,
      `secrets ${chat.joiner.seatSecret} ${chat.creator.seatSecret}`,
    ];
    const sent = [];
    for (const [k, text] of texts.entries()) {
      const ack = await send(chat, chat.jsock, chat.joiner, chat.creator, text, { burnAfterReading: k % 2 === 0 });
      assert.equal(ack.ok, true, JSON.stringify(ack));
      sent.push(ack.messageId);
      const created = await chat.sock.next(ChatEvents.MessageCreated);
      assert.equal(decrypt(chat.code, chat.creator, chat.joiner, created.data.body), text);
    }
    // The creator answers, so both directions of the ratchet have written.
    assert.equal((await send(chat, chat.sock, chat.creator, chat.joiner, `reply ${needles.plaintext}`)).ok, true);
    // Deleted and burned rows are exactly what free pages keep.
    assert.deepEqual(await chat.jsock.request(ChatEvents.DeleteMessage, { chatId: chat.code, messageId: sent[1] }), { ok: true });
    assert.deepEqual(await chat.sock.request(ChatEvents.MessageBurn, { chatId: chat.code, messageId: sent[0] }), { ok: true });
    // Plaintext the server is offered directly, which it must drop.
    await chat.jsock.request(ChatEvents.SetNickname, { chatId: chat.code, participantId: chat.joiner.deviceId, nickname: needles.nickname });
    await c.post("/v1/chats/reports", { code: chat.code, seatSecret: chat.joiner.seatSecret, reason: needles.reportText });
    assert.deepEqual(search(worker.persistDir, needles), [], "during the chat");

    if (ending === "wipe") await chat.sock.request(ChatEvents.PanicWipe, { chatId: chat.code });
    if (ending === "block") assert.equal((await c.post("/v1/chats/block", { code: chat.code, seatSecret: chat.creator.seatSecret })).status, 201);
    if (ending === "leave") {
      await chat.jsock.request(ChatEvents.Leave, { chatId: chat.code });
      await chat.sock.request(ChatEvents.Leave, { chatId: chat.code });
    }
    if (ending === "expiry") {
      // Every message expires and is swept first, then the chat ends at chatEndsAt.
      await roomHook(worker, chat.code, "clock", { offsetMs: 2 * 3_600_000 });
      await roomHook(worker, chat.code, "alarm");
      assert.equal(roomTables(worker, chat.ref).message.length, 0);
      await roomHook(worker, chat.code, "clock", { offsetMs: chat.chatEndsAt + 1000 - Date.now() });
      await roomHook(worker, chat.code, "alarm");
    }
    assert.equal((await chat.sock.closed).code, 4410);
    assert.equal(roomTables(worker, chat.ref).chat[0].state, "ended");
    assert.deepEqual(search(worker.persistDir, needles), [], "after the end");

    await roomHook(worker, chat.code, "clock", { offsetMs: chat.chatEndsAt + DAY + 1000 - Date.now() });
    await roomHook(worker, chat.code, "alarm");
    assert.deepEqual(roomTables(worker, chat.ref) ?? {}, {});
    assert.deepEqual(search(worker.persistDir, needles), [], "after the purge");
  });
}

test("and after the runtime stops, which checkpoints the WAL", async () => {
  await worker.stop();
  assert.ok(Object.keys(allNeedles).length >= 32, "the chats above didn't run");
  assert.deepEqual(search(worker.persistDir, allNeedles), []);
});

// C2 (docs/plans/cf-backend/PLAN.md, S1): the server writes no secret. The test plants needles,
// runs a chat, and searches every byte the runtime persisted (SQLite files, WAL, shm and free
// pages alike) for each needle as UTF-8, hex, and base64/base64url at all three byte offsets.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { after, before, test } from "node:test";
import { ChatEvents, client, createChat, encrypt, filesUnder, founding, hello, newDevice, roomRef, startWorker } from "./harness.mjs";

/** The forms a needle could be stored in. Base64 is cut to the characters that depend only on the needle. */
export function encodings(needle) {
  const bytes = Buffer.from(needle, "utf8");
  const forms = { utf8: bytes.toString("latin1"), hex: bytes.toString("hex"), hexUpper: bytes.toString("hex").toUpperCase() };
  for (const k of [0, 1, 2]) {
    const s = Buffer.concat([Buffer.alloc(k, 0xff), bytes]).toString("base64");
    const start = [0, 2, 3][k];
    const end = Math.floor((k + bytes.length) / 3) * 4;
    const core = s.slice(start, end);
    forms[`base64@${k}`] = core;
    forms[`base64url@${k}`] = core.replace(/\+/g, "-").replace(/\//g, "_");
  }
  return forms;
}

/** Every (needle, form, file) found under `dir`. Files are compared as latin1, byte for byte. */
export function search(dir, needles) {
  const hits = [];
  for (const file of filesUnder(dir)) {
    const text = readFileSync(file).toString("latin1");
    for (const [name, needle] of Object.entries(needles))
      for (const [form, value] of Object.entries(encodings(needle)))
        if (text.includes(value)) hits.push(`${name} as ${form} in ${relative(dir, file)}`);
  }
  return hits;
}

const tag = () => randomBytes(6).toString("hex");
let worker;
const needles = {};

before(async () => {
  worker = await startWorker();
});

after(async () => {
  await worker?.stop();
  worker?.cleanup();
});

test("the search finds every needle in every form in a control file", () => {
  const dir = mkdtempSync(join(tmpdir(), "brnr-leak-control-"));
  try {
    const sample = { a: `control-${tag()}`, b: "203.0.113.77", c: "0123456789ab" };
    for (const [name, needle] of Object.entries(sample))
      for (const [form, value] of Object.entries(encodings(needle))) {
        // The form sits inside random bytes, as it would inside a SQLite page.
        const k = Number(form.split("@")[1] ?? 0);
        const raw = form.startsWith("base64")
          ? Buffer.concat([Buffer.alloc(k, 0xff), Buffer.from(needle)]).toString(form.startsWith("base64url") ? "base64url" : "base64")
          : value;
        writeFileSync(join(dir, `${name}-${form}`), Buffer.concat([randomBytes(50), Buffer.from(raw, "latin1"), randomBytes(50)]));
      }
    const hits = search(dir, sample);
    for (const [name, needle] of Object.entries(sample))
      for (const form of Object.keys(encodings(needle)))
        assert.ok(hits.some((h) => h.startsWith(`${name} as ${form} in`)), `control missed ${name} as ${form}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("no planted secret reaches the Durable Object's storage, during the chat or after it", async () => {
  const ip = "203.0.113.77";
  const c = client(worker, { ip });
  const creator = newDevice();
  const joiner = newDevice();
  const created = await createChat(c, creator);
  assert.equal(created.status, 201);
  const { code } = created.body;
  const ref = await roomRef(code);
  const chat = founding(code, creator);
  Object.assign(needles, {
    code,
    ip,
    creatorSeatSecret: creator.seatSecret,
    joinerSeatSecret: joiner.seatSecret,
    invitePsk: chat.invite.psk,
    plaintext: `plaintext-needle-${tag()}`,
    nickname: `Nickname${tag()}`,
    reportText: `report-needle-${tag()}`,
  });

  const csock = c.socket(ref);
  assert.equal((await hello(csock, code, creator)).ok, true);
  const bundleAck = await csock.request(ChatEvents.PrekeyBundlePublish, { v: 3, chatId: code, participantId: creator.deviceId, bundle: chat.bundle });
  assert.deepEqual(bundleAck, { ok: true });
  assert.equal((await c.post("/v1/chats/availability", { code })).body.status, "waiting");
  const jsock = c.socket(ref);
  assert.equal((await hello(jsock, code, joiner, "claim")).ok, true);

  const send = (sock, from, to, text) =>
    sock.request(ChatEvents.SendMessage, { chatId: code, bodyType: "e2ee", body: encrypt(code, from, to, text, chat), clientMessageId: randomUUID() });
  for (const text of [
    needles.plaintext,
    JSON.stringify({ control: "nickname", nickname: needles.nickname }),
    `the psk is ${needles.invitePsk}`,
    `my secret is ${joiner.seatSecret}`,
  ])
    assert.equal((await send(jsock, joiner, creator, text)).ok, true);
  for (let i = 0; i < 20; i++) assert.equal((await send(jsock, joiner, creator, `${needles.plaintext} ${i}`)).ok, true);

  // Plaintext the server is offered directly. It must refuse or drop it without writing it.
  await jsock.request(ChatEvents.SetNickname, { chatId: code, nickname: needles.nickname });
  await c.post("/v1/chats/reports", { code, seatSecret: joiner.seatSecret, reason: needles.reportText });
  // A rejoin syncs every message, so restored bodies (with the code) pass through the room.
  assert.equal((await hello(c.socket(ref), code, creator, "rejoin")).ok, true);

  assert.deepEqual(search(worker.persistDir, needles), [], "during the chat");

  // S1 has no end yet (S2 adds it): stopping the runtime checkpoints the WAL, which is the last
  // point the bytes can change.
  await worker.stop();
  assert.deepEqual(search(worker.persistDir, needles), [], "after the runtime stopped");
});

// C8 (docs/plans/cf-backend/PLAN.md, S4): sealed reports against `wrangler dev --local`.
// The room verifies a report's items and charges the chat 2 units; the Worker seals the result to
// the reviewer's X25519 key and stores it in ReportInbox; scripts/review-reports.mjs, holding the
// private key in a file outside the repo, lists, opens and deletes reports with the admin token.
// Every sealed report the tests store is opened with that script.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  ChatEvents,
  client,
  e2ee,
  joinChat,
  openChat,
  roomTables,
  search,
  send,
  startWorker,
} from "./harness.mjs";

/** The repo's scripts/review-reports.mjs, found by walking up, so C9's mutant copies find it too. */
function findScript() {
  for (let dir = dirname(fileURLToPath(import.meta.url)); dir !== dirname(dir); dir = dirname(dir)) {
    const p = join(dir, "scripts", "review-reports.mjs");
    if (existsSync(p)) return { script: p, repo: dir };
  }
  throw new Error("scripts/review-reports.mjs not found");
}
const { script: SCRIPT, repo: REPO } = findScript();

const TOKEN = randomBytes(32).toString("base64url");
const keyDir = mkdtempSync(join(tmpdir(), "brnr-report-key-"));
const KEY = join(keyDir, "report-key.jwk");
const OTHER_KEY = join(keyDir, "other-key.jwk");

/** Runs the review script; `env` adds to the process env. */
function review(args, env = {}) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: "utf8",
    env: { ...process.env, REPORT_ADMIN_TOKEN: "", ...env },
    timeout: 60_000,
  });
  if (r.error) throw r.error;
  return r;
}

/** The public key keygen prints, as `REPORT_PUBLIC_KEY=<base64url>`. */
function keygen(path) {
  const r = review(["keygen", "--key", path]);
  assert.equal(r.status, 0, r.stderr);
  const m = /^REPORT_PUBLIC_KEY=([A-Za-z0-9_-]{43})$/m.exec(r.stdout);
  assert.ok(m, `keygen printed no public key:\n${r.stdout}`);
  return m[1];
}

let worker;
/** As production runs before the owner's setup: TEST_HOOKS off, no reviewer key and no admin token. */
let production;
let publicKey;

before(async () => {
  publicKey = keygen(KEY);
  keygen(OTHER_KEY);
  [worker, production] = await Promise.all([
    startWorker({ vars: { REPORT_PUBLIC_KEY: publicKey, REPORT_ADMIN_TOKEN: TOKEN } }),
    // The key cleared on purpose: wrangler.jsonc now carries the real one.
    startWorker({ vars: { TEST_HOOKS: "", REPORT_PUBLIC_KEY: "" } }),
  ]);
});

after(async () => {
  for (const w of [worker, production]) {
    await w?.stop();
    w?.cleanup();
  }
  rmSync(keyDir, { recursive: true, force: true });
});

const c = () => client(worker);

/** Every report in the inbox, opened by the script with `key`. Fails the test if one can't be opened. */
function listOpened(key = KEY, w = worker) {
  const r = review(["list", "--key", key, "--url", w.base], { REPORT_ADMIN_TOKEN: TOKEN });
  assert.equal(r.status, 0, `review list failed:\n${r.stderr}`);
  return JSON.parse(r.stdout);
}

/** The inbox's test hook: `clock` {offsetMs}, `alarm`, `state`, `fill` {n}. */
async function inboxHook(op, data = {}) {
  const r = await fetch(`${worker.base}/__test/reports`, {
    method: "POST",
    headers: { "content-type": "application/json", "cf-connecting-ip": "198.51.100.250" },
    body: JSON.stringify({ op, ...data }),
  });
  if (!r.ok) throw new Error(`inbox hook ${op}: ${r.status} ${await r.text()}`);
  return r.json();
}

function admin(method, query = "", { token = TOKEN, w = worker } = {}) {
  return fetch(`${w.base}/v1/admin/reports${query}`, {
    method,
    headers: { "cf-connecting-ip": "198.51.100.251", ...(token === null ? {} : { authorization: `Bearer ${token}` }) },
  });
}

/**
 * A chat with both seats and one message from the joiner to the creator, which the creator
 * opened: what the web app's report sheet holds. `text` is the message's plaintext.
 */
async function chatWithMessage(text) {
  const chat = await joinChat(c(), await openChat(c()));
  const sent = await send(chat, chat.jsock, chat.joiner, chat.creator, text);
  assert.equal(sent.ok, true);
  const created = await chat.sock.next(ChatEvents.MessageCreated);
  const message = e2ee.parseMessage(created.data.body);
  chat.creator.session ??= e2ee.acceptSession({
    conversationId: chat.code,
    self: chat.creator.identity,
    message,
    lookupPrekey: () => chat.creator.prekey,
  });
  const opened = e2ee.decrypt({
    state: chat.creator.session,
    message,
    expectedAd: { conversationId: chat.code, senderDeviceId: chat.joiner.deviceId, recipientDeviceId: chat.creator.deviceId },
  });
  chat.creator.session = opened.state;
  const disclosure = e2ee.buildReportDisclosure([
    { envelopeId: created.data.messageId, message, messageKey: opened.messageKey, plaintext: opened.plaintext },
  ]);
  return Object.assign(chat, { item: disclosure.items[0], messageId: created.data.messageId, ownAck: sent });
}

function report(chat, over = {}, w = worker) {
  return client(w).post("/v1/chats/reports", {
    code: chat.code,
    seatSecret: chat.creator.seatSecret,
    category: "THREATENING",
    items: [chat.item],
    ...over,
  });
}

const unitsOf = (chat) => roomTables(worker, chat.ref).chat[0].units;

describe("the review script's key", () => {
  test("keygen writes the private key owner-only and refuses to overwrite it", () => {
    assert.equal(statSync(KEY).mode & 0o777, 0o600);
    const before = readFileSync(KEY, "utf8");
    const again = review(["keygen", "--key", KEY]);
    assert.notEqual(again.status, 0);
    assert.equal(readFileSync(KEY, "utf8"), before);
  });

  test("keygen refuses a key file inside the repo", () => {
    const inside = join(REPO, `report-key-${randomUUID()}.jwk`);
    const r = review(["keygen", "--key", inside]);
    assert.notEqual(r.status, 0);
    assert.equal(existsSync(inside), false);
  });
});

describe("POST /v1/chats/reports", () => {
  test("a verified report is sealed, stored, and opened by the script with the chat code and plaintext", async () => {
    const text = `threat-${randomUUID()}`;
    const note = `note-${randomUUID()}`;
    const chat = await chatWithMessage(text);
    const unitsBefore = unitsOf(chat);
    const r = await report(chat, { note });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.ok, true);
    assert.deepEqual(r.body.items, [{ envelopeId: chat.messageId, verified: true, senderSeat: "other" }]);
    // A report costs the chat 2 units: the room and ReportInbox.
    assert.equal(unitsOf(chat), unitsBefore + 2);

    const opened = listOpened().find((x) => x.id === r.body.reportId);
    assert.ok(opened, "the script lists the report");
    assert.equal(opened.report.code, chat.code);
    assert.equal(opened.report.category, "THREATENING");
    assert.equal(opened.report.note, note);
    assert.deepEqual(opened.report.items, [{ envelopeId: chat.messageId, verified: true, senderSeat: "other", plaintext: text }]);
    assert.ok(Number.isFinite(Date.parse(opened.report.reportedAt)));
  });

  test("nothing the report holds is stored in the clear: not its plaintext, note or chat code", async () => {
    const text = `leak-${randomUUID()}`;
    const note = `leaknote-${randomUUID()}`;
    const chat = await chatWithMessage(text);
    const r = await report(chat, { note });
    assert.equal(r.status, 201);
    // The message itself is relayed ciphertext; only the report could hold these in the clear.
    assert.deepEqual(search(worker.persistDir, { plaintext: text, note, code: chat.code }), []);
    assert.ok(listOpened().some((x) => x.id === r.body.reportId && x.report.note === note));
  });

  test("the script can't open a report with any other key", async () => {
    const chat = await chatWithMessage(`other-${randomUUID()}`);
    assert.equal((await report(chat)).status, 201);
    const r = review(["list", "--key", OTHER_KEY, "--url", worker.base], { REPORT_ADMIN_TOKEN: TOKEN });
    assert.notEqual(r.status, 0);
  });

  test("items are judged: a forged plaintext, the reporter's own message and an unknown id are not verified", async () => {
    const chat = await chatWithMessage(`real-${randomUUID()}`);
    const own = await send(chat, chat.sock, chat.creator, chat.joiner, `mine-${randomUUID()}`);
    assert.equal(own.ok, true);
    const ownMessage = (await chat.jsock.next(ChatEvents.MessageCreated)).data;
    const forged = { ...chat.item, plaintext: "something they never said" };
    const mine = { ...chat.item, envelopeId: ownMessage.messageId, message: JSON.parse(ownMessage.body) };
    const unknown = { ...chat.item, envelopeId: randomUUID() };
    const r = await report(chat, { items: [forged, mine, unknown] });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.deepEqual(r.body.items, [
      { envelopeId: chat.messageId, verified: false, senderSeat: "other" },
      { envelopeId: ownMessage.messageId, verified: false, senderSeat: "self" },
      { envelopeId: unknown.envelopeId, verified: false, senderSeat: "unknown" },
    ]);
    const opened = listOpened().find((x) => x.id === r.body.reportId);
    assert.equal(opened.report.items[0].plaintext, "something they never said");
    assert.equal(opened.report.items[0].verified, false);
  });

  test("a disclosed message altered from what was stored is not verified", async () => {
    const chat = await chatWithMessage(`alter-${randomUUID()}`);
    const otherChat = await chatWithMessage(`elsewhere-${randomUUID()}`);
    // A real, verifiable disclosure from another chat, claimed under this chat's message id.
    const r = await report(chat, { items: [{ ...otherChat.item, envelopeId: chat.messageId }] });
    assert.equal(r.status, 201);
    assert.deepEqual(r.body.items, [{ envelopeId: chat.messageId, verified: false, senderSeat: "other" }]);
  });

  test("a wrong seat secret, a missing chat and an ended chat get 403, and nothing is stored", async () => {
    const chat = await chatWithMessage(`forbidden-${randomUUID()}`);
    const count = listOpened().length;
    const stranger = randomBytes(32).toString("base64url");
    assert.equal((await report(chat, { seatSecret: stranger })).status, 403);
    assert.equal((await report(chat, { code: "000000000000" })).status, 403);
    const blocked = await c().post("/v1/chats/block", { code: chat.code, seatSecret: chat.joiner.seatSecret });
    assert.equal(blocked.status, 201);
    assert.equal((await report(chat)).status, 403);
    assert.equal(listOpened().length, count);
  });

  test("a seat files at most 3 reports, the 4th is 429 and uncharged, and the other seat still can", async () => {
    const chat = await chatWithMessage(`limit-${randomUUID()}`);
    for (let i = 0; i < 3; i++) assert.equal((await report(chat)).status, 201);
    const units = unitsOf(chat);
    const fourth = await report(chat);
    assert.equal(fourth.status, 429);
    assert.deepEqual(fourth.body, { code: "REPORT_LIMIT" });
    assert.equal(unitsOf(chat), units);
    const other = await report(chat, { seatSecret: chat.joiner.seatSecret, items: [{ ...chat.item, envelopeId: randomUUID() }] });
    assert.equal(other.status, 201);
  });

  test("a report too big to seal is 413 before the room spends one of the seat's reports (review W4)", async () => {
    const chat = await chatWithMessage(`big-${randomUUID()}`);
    const units = unitsOf(chat);
    // 20 items of 2,048 three-byte characters: about 123 KB of JSON, past the 64 KiB sealed cap.
    const items = Array.from({ length: 20 }, () => ({ ...chat.item, envelopeId: randomUUID(), plaintext: "語".repeat(2048) }));
    const big = await report(chat, { items });
    assert.equal(big.status, 413);
    assert.deepEqual(big.body, { code: "TOO_LARGE" });
    assert.equal(unitsOf(chat), units);
    for (let i = 0; i < 3; i++) assert.equal((await report(chat)).status, 201);
  });

  test("a malformed report is 400", async () => {
    const chat = await chatWithMessage(`bad-${randomUUID()}`);
    for (const over of [
      { category: "NOPE" },
      { items: [] },
      { items: Array(21).fill(chat.item) },
      { items: [{ ...chat.item, messageKey: "short" }] },
      { items: [{ ...chat.item, plaintext: "x".repeat(2049) }] },
      { note: "n".repeat(501) },
      { seatSecret: "not a secret" },
    ])
      assert.equal((await report(chat, over)).status, 400, JSON.stringify(Object.keys(over)));
  });

  test("a report whose sealed blob would pass 64 KiB is refused with 413 and not stored", async () => {
    const chat = await chatWithMessage(`big-${randomUUID()}`);
    const count = listOpened().length;
    // 20 items of 2,048 two-byte characters: about 80 KiB of plaintext.
    const items = Array.from({ length: 20 }, () => ({ ...chat.item, plaintext: "é".repeat(2048) }));
    const r = await report(chat, { items });
    assert.equal(r.status, 413, JSON.stringify(r.body));
    assert.equal(listOpened().length, count);
  });

  test("without a reviewer key configured, reports are refused with 503", async () => {
    const chat = await openChat(client(production));
    const r = await client(production).post("/v1/chats/reports", {
      code: chat.code,
      seatSecret: chat.creator.seatSecret,
      category: "SPAM",
      items: [{ envelopeId: randomUUID(), message: {}, messageKey: "A".repeat(43), plaintext: "x" }],
    });
    assert.equal(r.status, 503);
  });
});

describe("/v1/admin/reports", () => {
  test("a missing, wrong or wrong-length token is 401, for GET and DELETE", async () => {
    for (const method of ["GET", "DELETE"])
      for (const token of [null, "", `${TOKEN.slice(0, -1)}x`, TOKEN.slice(1), `${TOKEN}x`])
        assert.equal((await admin(method, method === "DELETE" ? `?id=${randomUUID()}` : "", { token })).status, 401, `${method} ${token}`);
    assert.equal((await admin("GET")).status, 200);
  });

  test("the admin listing holds only ids, sealed blobs and expiry days", async () => {
    const chat = await chatWithMessage(`listing-${randomUUID()}`);
    assert.equal((await report(chat)).status, 201);
    const body = await (await admin("GET")).json();
    assert.ok(body.reports.length > 0);
    for (const r of body.reports) {
      assert.deepEqual(Object.keys(r).sort(), ["expiresDay", "id", "sealed"]);
      assert.match(r.expiresDay, /^\d{4}-\d{2}-\d{2}$/);
      assert.equal(r.sealed.includes(chat.code), false);
    }
  });

  test("with no admin token configured, every admin request is 401", async () => {
    for (const method of ["GET", "DELETE"])
      for (const token of [null, "", "x"])
        assert.equal(
          (await admin(method, method === "DELETE" ? `?id=${randomUUID()}` : "", { token, w: production })).status,
          401,
          `${method} ${token}`,
        );
  });

  test("the script deletes a report, and it is gone", async () => {
    const chat = await chatWithMessage(`delete-${randomUUID()}`);
    const r = await report(chat);
    assert.equal(r.status, 201);
    const del = review(["delete", r.body.reportId, "--url", worker.base], { REPORT_ADMIN_TOKEN: TOKEN });
    assert.equal(del.status, 0, del.stderr);
    assert.equal(listOpened().some((x) => x.id === r.body.reportId), false);
  });
});

describe("ReportInbox", () => {
  test("reports expire by alarm 30 days on, and the alarm deletes their rows", async () => {
    const chat = await chatWithMessage(`expire-${randomUUID()}`);
    const r = await report(chat);
    assert.equal(r.status, 201);
    const { alarmAt, now } = await inboxHook("state");
    assert.ok(alarmAt !== null && alarmAt > now, "an alarm is set for the earliest expiry");
    // Day 29: still there after the alarm runs.
    await inboxHook("clock", { offsetMs: 29 * 86_400_000 });
    await inboxHook("alarm");
    assert.ok(listOpened().some((x) => x.id === r.body.reportId));
    // Day 32: past every expiry day; the alarm deletes every row.
    await inboxHook("clock", { offsetMs: 32 * 86_400_000 });
    assert.equal(listOpened().some((x) => x.id === r.body.reportId), false, "an expired report is hidden before the alarm");
    await inboxHook("alarm");
    const state = await inboxHook("state");
    assert.equal(state.rows, 0);
    await inboxHook("clock", { offsetMs: 0 });
  });

  test("the script pages through 200 reports, opening each, and deletes them in bulk", async () => {
    const chat = await chatWithMessage(`paging-${randomUUID()}`);
    const r = await report(chat);
    assert.equal(r.status, 201);
    const { sealed } = (await (await admin("GET")).json()).reports.find((x) => x.id === r.body.reportId);
    const { rows } = await inboxHook("state");
    await inboxHook("fill", { n: 200 - rows, sealed });
    // Two full pages: the first says another follows, the second that none does.
    const first = await (await admin("GET")).json();
    assert.equal(first.reports.length, 100);
    assert.ok(first.next);
    const second = await (await admin("GET", `?after=${first.next}`)).json();
    assert.equal(second.reports.length, 100);
    assert.equal(second.next, undefined);
    const opened = listOpened();
    assert.equal(opened.length, 200);
    const del = review(["delete", ...opened.map((x) => x.id), "--url", worker.base], { REPORT_ADMIN_TOKEN: TOKEN });
    assert.equal(del.status, 0, del.stderr);
    assert.equal((await inboxHook("state")).rows, 0);
  });

  test("the inbox stops at 500 reports with BUSY", async () => {
    const { rows } = await inboxHook("state");
    await inboxHook("fill", { n: 499 - rows });
    const chat = await chatWithMessage(`cap-${randomUUID()}`);
    assert.equal((await report(chat)).status, 201, "the 500th report is stored");
    const refused = await report(chat);
    assert.equal(refused.status, 503);
    assert.deepEqual(refused.body, { code: "BUSY" });
    assert.equal((await inboxHook("state")).rows, 500);
  });
});

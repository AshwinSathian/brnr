#!/usr/bin/env node
// The deployed backend, spoken to the way the app speaks to it (docs/plans/cf-backend: C20, C13,
// C16). Uses brnr-worker's test harness for the protocol (create, socket, hello, MessageV3), so
// what it sends is what the tests already hold the Worker to.
//
//   --target workers-dev   brnr-worker at its workers.dev address, before the route moves (C20)
//   --target prod          through chat.brnr.'s Worker and its binding, as the app does, plus
//                          brnr-api.; then the per-IP probe (C13)
//   --target prod --only-new   prod without the probe, plus the old backend's paths answering
//                          404 on both hosts (C16, after S8)
//
// A local or workers.dev run creates one chat and wipes it; a prod run creates none (Turnstile). Prints step
// names only, never a chat code. Exit 0 and a last line "PASS <target>" when every step holds.
//
// The probe: after a 60 s pause (so the chat test's requests have left the window), twenty
// lookups of random codes in under a minute through chat.brnr. At least one must be 429: the
// limit keys on CF-Connecting-IP, and brnr-worker answers 503, never 429, to a request that
// arrives without it, so a 429 shows the edge's address crossed the binding.
//
// Cloudflare refuses a client request that carries CF-Connecting-IP (403, "error code: 1000").
// The harness's client always sends one (local wrangler needs it), so this script removes it
// from every request the harness makes.
import { randomBytes, randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { ChatEvents, client, decrypt, encrypt, joinChat, openChat } from "../brnr-worker/test/harness.mjs";

const args = process.argv.slice(2);
const target = args[args.indexOf("--target") + 1];
const onlyNew = args.includes("--only-new");
const dropIp = (headers) => {
  const h = new Headers(headers);
  h.delete("cf-connecting-ip");
  return h;
};
if (!args.includes("--base")) {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (url, init = {}) => realFetch(url, { ...init, headers: dropIp(init.headers) });
  globalThis.WebSocket = class extends globalThis.WebSocket {
    constructor(url, opts = {}) {
      super(url, { ...opts, headers: Object.fromEntries(dropIp(opts.headers)) });
    }
  };
}

const APP = "https://chat.brnr.ashwinsathian.com";
const API = "https://brnr-api.ashwinsathian.com";
const DEV = "https://brnr-worker.ashwinsathyan19.workers.dev";
if (!["workers-dev", "prod"].includes(target) || !args.includes("--target")) {
  console.error("usage: worker-smoke.mjs --target workers-dev|prod [--only-new]");
  process.exit(2);
}

// --base: a local brnr-worker in place of workers.dev, to try this script itself.
const base = target === "prod" ? APP : args.includes("--base") ? args[args.indexOf("--base") + 1] : DEV;
const at = (url) => ({ base: url, wsBase: url.replace(/^http/, "ws") });
// The harness needs an address for local runs; it is removed before anything is sent.
const c = client(at(base), { ip: "192.0.2.1" });
const t0 = Date.now();
const step = (name) => console.log(`ok   ${name} (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
const check = (ok, what) => {
  if (!ok) throw new Error(what);
};
const status = async (url, init) => (await fetch(url, init)).status;
const CODE_ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz"; // CHAT_ID_REGEX's 32
const ref = () => randomBytes(32).toString("base64url").slice(0, 43);

let code = "";
try {
  for (const host of target === "prod" ? [APP, API] : [base]) {
    const r = await fetch(`${host}/v1/health`);
    check(r.status === 200 && (await r.json()).status === "ok", `${host}/v1/health: ${r.status}`);
  }
  step("health");

  if (target === "prod") {
    const s = await (await fetch(`${APP}/__brnr/status`)).json();
    check(s.up === true, "/__brnr/status is not up");
    // Wrong token: brnr-worker answers 401 on its own host; the app's origin never forwards it.
    const auth = { headers: { authorization: `Bearer ${"x".repeat(44)}` } };
    check((await status(`${API}/v1/admin/reports`, auth)) === 401, "admin on brnr-api. isn't 401");
    check((await status(`${APP}/v1/admin/reports`, auth)) === 404, "admin on chat.brnr. isn't 404");
    step("status and admin");
  }

  if (onlyNew) {
    for (const url of [`${API}/v1/auth/burner`, `${API}/socket.io/?EIO=4&transport=polling`, `${APP}/v1/auth/burner`]) {
      check((await status(url, { method: url.includes("burner") ? "POST" : "GET" })) === 404, `${url} isn't 404`);
    }
    step("the old backend's paths are gone");
  }

  // In production a create needs a Turnstile token, which only a browser can earn (adversarial
  // review W3): a create without one is refused and costs nothing. The chat itself is checked in
  // a browser after a deploy (MAINTENANCE.md).
  if (target === "prod") {
    const r = await c.post("/v1/chats", { chatTtl: "24h", deviceId: randomUUID(), boxPk: "A".repeat(43), seatSecretHash: "0".repeat(64) });
    check(r.status === 403 && r.body?.code === "CHALLENGE", `create without Turnstile: ${r.status}`);
    step("a create without Turnstile is refused");
  } else {
  // Create, both seats, a message each way (encrypted and read back), then a wipe ends it for both.
  const chat = await joinChat(c, await openChat(c));
  code = chat.code;
  // The joiner speaks first: its session starts from the creator's published bundle.
  const sent = await chat.jsock.request(ChatEvents.SendMessage, {
    chatId: code,
    bodyType: "e2ee",
    body: encrypt(code, chat.joiner, chat.creator, "smoke one", chat),
  });
  check(sent.ok, `send: ${JSON.stringify(sent)}`);
  const one = await chat.sock.next(ChatEvents.MessageCreated, 15_000);
  check(decrypt(code, chat.creator, chat.joiner, one.data.body) === "smoke one", "the creator read something else");
  const back = await chat.sock.request(ChatEvents.SendMessage, {
    chatId: code,
    bodyType: "e2ee",
    body: encrypt(code, chat.creator, chat.joiner, "smoke two", chat),
  });
  check(back.ok, `reply: ${JSON.stringify(back)}`);
  const two = await chat.jsock.next(ChatEvents.MessageCreated, 15_000);
  check(decrypt(code, chat.joiner, chat.creator, two.data.body) === "smoke two", "the joiner read something else");
  step("chat: create, join, a message each way");

  check((await chat.sock.request(ChatEvents.PanicWipe, { chatId: code })).ok, "wipe refused");
  for (const s of [chat.sock, chat.jsock]) {
    const ended = await s.next(ChatEvents.Ended, 15_000);
    check(ended.data.reason === "wiped", `ended: ${ended.data.reason}`);
  }
  await Promise.all([chat.sock.close(), chat.jsock.close()]);
  step("wipe ends it for both");
  }

  // A room that doesn't exist answers and closes 4404; another origin can't open a socket at all.
  const missing = c.socket(ref());
  check((await missing.next(ChatEvents.Error, 15_000)).data.code === "CHAT_NOT_FOUND", "missing room: no CHAT_NOT_FOUND");
  check((await missing.closed).code === 4404, "missing room: not closed 4404");
  const foreign = client(at(base), { ip: "192.0.2.1", origin: "https://brnr.ashwinsathian.com" }).socket(ref());
  check((await foreign.closed).code !== 1000 && !(await foreign.open.then(() => true, () => false)), "another origin opened a socket");
  step("missing room 4404, foreign origin refused");

  if (target === "prod" && !onlyNew) {
    await sleep(60_000);
    const seen = [];
    for (let i = 0; i < 20; i++) {
      const r = await fetch(`${APP}/v1/chats/availability`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code: Array.from(randomBytes(12), (b) => CODE_ALPHABET[b & 31]).join("") }),
      });
      await r.body?.cancel();
      seen.push(r.status);
    }
    check(seen.includes(429), `no 429 in twenty lookups: ${seen.join(",")}`);
    step(`per-IP limit holds through the binding (${seen.indexOf(429) + 1}th lookup limited)`);
  }
  console.log(`PASS ${target}${onlyNew ? " --only-new" : ""}`);
  process.exit(0);
} catch (e) {
  if (process.env.SMOKE_DEBUG) console.error(e);
  let why = String(e?.message ?? e).split("\n")[0];
  if (code) why = why.replaceAll(code, "<code>");
  console.error(`FAIL ${target}: ${why}`);
  process.exit(1);
}

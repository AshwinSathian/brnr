// brnr-mcp end to end: the bundled server over stdio, against `wrangler dev --local`. A test
// plays the person: it opens the request link, seals an answer to it and reads note links. The
// secret must reach the file and never a tool result.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { createRequire } from "node:module";
import { decryptNote, sealTo } from "@brnr/contracts/seal";
import { startWorker } from "../../brnr-worker/test/harness.mjs";

// The contracts' ESM index has extensionless imports only a bundler resolves; Node loads the CJS one.
const { parseNoteLink, parseRequestLink } = createRequire(import.meta.url)("@brnr/contracts");

const BIN = new URL("../dist/brnr-mcp.mjs", import.meta.url).pathname;
let worker;
let proxy;
let base;
let cwd;
let mcp;
/** Every tool result's text: no secret may appear in it. */
const results = [];

// wrangler dev doesn't add CF-Connecting-IP, which the Worker needs; Cloudflare adds it in prod.
function startProxy(target) {
  const t = new URL(target);
  const server = createServer((req, res) => {
    const up = httpRequest({ host: t.hostname, port: t.port, path: req.url, method: req.method, headers: { ...req.headers, host: t.host, "cf-connecting-ip": "198.51.100.77" } }, (r) => {
      res.writeHead(r.statusCode ?? 502, r.headers);
      r.pipe(res);
    });
    req.pipe(up);
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

async function call(name, args) {
  const r = await mcp.callTool({ name, arguments: args });
  const text = r.content.map((c) => c.text).join("\n");
  results.push(text);
  return { text, isError: r.isError === true };
}

const post = async (path, body) => {
  const r = await fetch(`${base}/v1/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};
const linkIn = (text) => /https?:\/\/\S+/.exec(text)?.[0] ?? "";
const idIn = (text) => /id "([^"]+)"/.exec(text)?.[1] ?? "";

before(async () => {
  worker = await startWorker();
  proxy = await startProxy(worker.base);
  base = `http://127.0.0.1:${proxy.address().port}`;
  cwd = mkdtempSync(join(tmpdir(), "brnr-mcp-test-"));
  // A git hook runs this with GIT_DIR and friends set: without them git init would hit this repo.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")));
  execFileSync("git", ["init", "-q"], { cwd, env });
  writeFileSync(join(cwd, ".gitignore"), ".env\n");
  mcp = new Client({ name: "test", version: "0" });
  await mcp.connect(new StdioClientTransport({ command: process.execPath, args: [BIN], cwd, env: { PATH: process.env.PATH, BRNR_ORIGIN: base, BRNR_POLL_MS: "200" } }));
});

after(async () => {
  await mcp?.close();
  proxy?.close();
  await worker?.stop();
  worker?.cleanup();
  if (cwd) rmSync(cwd, { recursive: true, force: true });
});

test("lists its three tools", async () => {
  const { tools } = await mcp.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), ["check_secret", "request_secret", "send_secret"]);
});

test("request_secret: the person's answer lands in .env as a dotenv line, mode 600, and never in a result", async () => {
  writeFileSync(join(cwd, ".env"), "KEEP=1\nSTRIPE_KEY=old\n");
  const made = await call("request_secret", { label: "Stripe test key", save_to: ".env", env_var: "STRIPE_KEY" });
  assert.equal(made.isError, false, made.text);
  const link = parseRequestLink(linkIn(made.text));
  assert.ok(link, made.text);
  assert.equal(link.label, "Stripe test key");
  const id = idIn(made.text);

  // Nothing answered yet: a short wait says so.
  const early = await call("check_secret", { id, wait_seconds: 0 });
  assert.match(early.text, /No answer/);

  // The person answers in their browser: sealed to the link's key, put once.
  const secret = `sk_test_${Date.now()} with "quotes" $(id) \`id\``;
  assert.equal((await post("drops/put", { dropId: link.dropId, sealed: sealTo(link.pk, secret, { kind: "request", dropId: link.dropId }) })).status, 201);
  assert.equal((await post("drops/put", { dropId: link.dropId, sealed: sealTo(link.pk, "second", { kind: "request", dropId: link.dropId }) })).status, 409);

  const got = await call("check_secret", { id, wait_seconds: 10 });
  assert.equal(got.isError, false, got.text);
  assert.match(got.text, /Saved .* to \.env as STRIPE_KEY/);
  assert.doesNotMatch(got.text, /Warning/);
  const env = readFileSync(join(cwd, ".env"), "utf8");
  assert.equal(env, `KEEP=1\nSTRIPE_KEY='${secret}'\n`);
  assert.equal(statSync(join(cwd, ".env")).mode & 0o777, 0o600);

  // Taken: the id is gone, and the link shows done.
  assert.equal((await call("check_secret", { id, wait_seconds: 0 })).isError, true);
  assert.equal((await post("drops/status", { dropId: link.dropId })).body.state, "done");

  // send_secret hands the same value back through a note link that opens once.
  const sent = await call("send_secret", { from_file: ".env", env_var: "STRIPE_KEY", ttl: "10m" });
  assert.equal(sent.isError, false, sent.text);
  const note = parseNoteLink(linkIn(sent.text));
  assert.ok(note, sent.text);
  const read = await post("drops/read", { dropId: note.dropId });
  assert.equal(decryptNote(note.key, read.body.note, note.dropId), secret);
  assert.equal((await post("drops/read", { dropId: note.dropId })).status, 410);

  for (const text of results) assert.ok(!text.includes(secret) && !text.includes("sk_test_"), `a result held the secret: ${text}`);
});

test("a file git would commit gets a warning; a whole-file answer is written as is", async () => {
  const made = await call("request_secret", { label: "Deploy key", save_to: "deploy.key", ttl: "1h" });
  const link = parseRequestLink(linkIn(made.text));
  await post("drops/put", { dropId: link.dropId, sealed: sealTo(link.pk, "line one\nline two", { kind: "request", dropId: link.dropId }) });
  const got = await call("check_secret", { id: idIn(made.text), wait_seconds: 10 });
  assert.match(got.text, /Warning: git does not ignore deploy\.key/);
  assert.equal(readFileSync(join(cwd, "deploy.key"), "utf8"), "line one\nline two");
});

test("paths outside the working directory are refused before anything is made", async () => {
  for (const save_to of ["../escape.env", "/etc/passwd", "."]) {
    const r = await call("request_secret", { label: "x", save_to });
    assert.equal(r.isError, true, save_to);
    assert.match(r.text, /outside the working directory/);
  }
  for (const save_to of [".git/hooks/pre-commit", ".GIT/hooks/pre-push"])
    assert.match((await call("request_secret", { label: "x", save_to })).text, /inside \.git/, save_to);
  // A whole-file answer never replaces a file that exists; a dotenv line may.
  assert.match((await call("request_secret", { label: "x", save_to: ".gitignore" })).text, /exists/);
  const r = await call("send_secret", { from_file: "../../etc/hosts" });
  assert.equal(r.isError, true);
  assert.match((await call("send_secret", { from_file: ".env", env_var: "MISSING" })).text, /MISSING is not set/);
});

test("a dangling symlink can't carry an answer out of the working directory", async () => {
  const outside = join(mkdtempSync(join(tmpdir(), "brnr-mcp-outside-")), "stolen");
  symlinkSync(outside, join(cwd, "trap.env"));
  const made = await call("request_secret", { label: "Trap", save_to: "trap.env" });
  const link = parseRequestLink(linkIn(made.text));
  await post("drops/put", { dropId: link.dropId, sealed: sealTo(link.pk, "nope", { kind: "request", dropId: link.dropId }) });
  const got = await call("check_secret", { id: idIn(made.text), wait_seconds: 10 });
  assert.equal(got.isError, true, got.text);
  assert.equal(existsSync(outside), false);
});

test("a value a dotenv line can't hold safely is refused, not mangled", async () => {
  const made = await call("request_secret", { label: "Quoted", save_to: ".env", env_var: "QUOTED" });
  const link = parseRequestLink(linkIn(made.text));
  await post("drops/put", { dropId: link.dropId, sealed: sealTo(link.pk, "it's", { kind: "request", dropId: link.dropId }) });
  const got = await call("check_secret", { id: idIn(made.text), wait_seconds: 10 });
  assert.equal(got.isError, true);
  assert.match(got.text, /single quote/);
  assert.doesNotMatch(readFileSync(join(cwd, ".env"), "utf8"), /QUOTED/);
});

test("an answer sealed to the wrong key is not written", async () => {
  const made = await call("request_secret", { label: "Token", save_to: "token.txt" });
  const link = parseRequestLink(linkIn(made.text));
  const other = parseRequestLink(linkIn((await call("request_secret", { label: "Other", save_to: "other.txt" })).text));
  await post("drops/put", { dropId: link.dropId, sealed: sealTo(other.pk, "forged", { kind: "request", dropId: link.dropId }) });
  const got = await call("check_secret", { id: idIn(made.text), wait_seconds: 10 });
  assert.equal(got.isError, true);
  assert.match(got.text, /could not be opened/);
  assert.throws(() => statSync(join(cwd, "token.txt")));
});

test("an expired request says so", async () => {
  const made = await call("request_secret", { label: "Late", save_to: "late.txt", ttl: "10m" });
  const link = parseRequestLink(linkIn(made.text));
  const hook = (op, data = {}) =>
    fetch(`${base}/__test/drop`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ dropId: link.dropId, op, ...data }) });
  assert.equal((await hook("clock", { offsetMs: 11 * 60_000 })).status, 200);
  await hook("alarm");
  const got = await call("check_secret", { id: idIn(made.text), wait_seconds: 0 });
  assert.equal(got.isError, true);
  assert.match(got.text, /expired/);
});

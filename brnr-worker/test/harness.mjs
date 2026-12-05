// Shared by the Worker's tests (docs/plans/cf-backend/PLAN.md, C1 and C2): runs the real runtime
// with `wrangler dev --local`, talks to it the way a client does, and reads what it persisted.
import { spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { createE2ee } from "brnr-e2ee";

export const WRANGLER = "wrangler@4.171.0";
export const ORIGIN = "https://chat.brnr.ashwinsathian.com";
const WORKSPACE = fileURLToPath(new URL("..", import.meta.url));
// The contracts' ESM build has extensionless imports only a bundler resolves; Node loads the CJS one.
const contracts = createRequire(import.meta.url)("@brnr/contracts");
export const { ChatEvents, ACK_EVENT, roomRef, roomSocketPath, CHAT_ID_REGEX, E2EE_PROTOCOL } = contracts;

export const e2ee = createE2ee();

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

/**
 * Starts brnr-worker under `wrangler dev --local` with a fresh persist directory. `stop()` ends
 * the process (SQLite checkpoints on shutdown) and leaves the directory for inspection;
 * `cleanup()` removes it.
 */
export async function startWorker() {
  const [port, inspector] = [await freePort(), await freePort()];
  const persistDir = mkdtempSync(join(tmpdir(), "brnr-worker-test-"));
  const child = spawn(
    "npx",
    ["-y", WRANGLER, "dev", "--local", "--ip", "127.0.0.1", "--port", String(port), "--inspector-port", String(inspector),
      "--persist-to", persistDir, "--show-interactive-dev-session=false", "--log-level", "warn"],
    { cwd: WORKSPACE, env: { ...process.env, WRANGLER_SEND_METRICS: "false" }, detached: true, stdio: ["ignore", "pipe", "pipe"] },
  );
  let output = "";
  child.stdout.on("data", (d) => (output += d));
  child.stderr.on("data", (d) => (output += d));
  const exited = new Promise((resolve) => child.once("exit", resolve));
  const base = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 120_000;
  for (;;) {
    if (child.exitCode !== null) throw new Error(`wrangler dev exited ${child.exitCode}:\n${output}`);
    try {
      if ((await fetch(`${base}/v1/health`)).ok) break;
    } catch {
      // Not listening yet.
    }
    if (Date.now() > deadline) throw new Error(`wrangler dev did not start in 120 s:\n${output}`);
    await new Promise((r) => setTimeout(r, 300));
  }
  let stopped = false;
  return {
    base,
    wsBase: base.replace("http", "ws"),
    persistDir,
    output: () => output,
    async stop() {
      if (stopped) return;
      stopped = true;
      process.kill(-child.pid, "SIGINT");
      const timer = setTimeout(() => process.kill(-child.pid, "SIGKILL"), 10_000);
      await exited;
      clearTimeout(timer);
    },
    cleanup() {
      rmSync(persistDir, { recursive: true, force: true });
    },
  };
}

/**
 * A client of the Worker. Every URL it requests is kept in `requestLines`, shared by all clients
 * made from one log, so a test can check no chat code ever rode in a URL.
 */
export function client(worker, { ip = "198.51.100.7", origin = ORIGIN, requestLines = [] } = {}) {
  const headers = { "cf-connecting-ip": ip, origin };
  return {
    requestLines,
    async post(path, body) {
      const url = `${worker.base}${path}`;
      requestLines.push(`POST ${url}`);
      const r = await fetch(url, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const text = await r.text();
      return { status: r.status, body: text ? JSON.parse(text) : null };
    },
    async get(path) {
      const url = `${worker.base}${path}`;
      requestLines.push(`GET ${url}`);
      const r = await fetch(url, { headers });
      const text = await r.text();
      return { status: r.status, body: text ? JSON.parse(text) : null };
    },
    socket(ref, extra = {}) {
      const url = `${worker.wsBase}${roomSocketPath(ref)}`;
      requestLines.push(`GET ${url}`);
      return openSocket(url, { ...headers, ...extra });
    },
  };
}

/** A socket with acks, an event queue and the close it ended with. */
function openSocket(url, headers) {
  const ws = new WebSocket(url, { headers });
  const events = [];
  const waiters = new Set();
  const acks = new Map();
  let nextId = 1;
  let opened;
  const open = new Promise((resolve, reject) => {
    ws.onopen = () => resolve();
    opened = reject;
  });
  const closed = new Promise((resolve) => {
    ws.onclose = (e) => {
      opened(new Error(`closed before open: ${e.code}`));
      resolve({ code: e.code, reason: e.reason });
    };
  });
  open.catch(() => {});
  ws.onerror = () => {};
  ws.onmessage = (e) => {
    if (e.data === "pong") return events.push({ ev: "pong" }), flush();
    const frame = JSON.parse(e.data);
    if (frame.ev === ACK_EVENT) return acks.get(frame.id)?.(frame.data);
    events.push(frame);
    flush();
  };
  function flush() {
    for (const w of waiters) {
      const i = events.findIndex(w.match);
      if (i >= 0) {
        waiters.delete(w);
        w.resolve(events.splice(i, 1)[0]);
      }
    }
  }
  const withTimeout = (p, ms, what) =>
    Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`timed out waiting for ${what}`)), ms).unref())]);
  return {
    open,
    closed,
    events,
    /** Sends `{id, ev, data}` and resolves with the ack's data. */
    async request(ev, data, ms = 5000) {
      await open;
      const id = nextId++;
      const ack = new Promise((resolve) => acks.set(id, resolve));
      ws.send(JSON.stringify({ id, ev, data }));
      return withTimeout(ack, ms, `ack of ${ev}`);
    },
    async raw(text) {
      await open;
      ws.send(text);
    },
    /** The next event named `ev` (or matching a predicate), taken off the queue. */
    next(ev, ms = 5000) {
      const match = typeof ev === "function" ? ev : (f) => f.ev === ev;
      return withTimeout(
        new Promise((resolve) => {
          waiters.add({ match, resolve });
          flush();
        }),
        ms,
        String(ev),
      );
    },
    close() {
      ws.close();
      return closed;
    },
  };
}

const b64u = (buf) => Buffer.from(buf).toString("base64url");
export const sha256Hex = (text) => createHash("sha256").update(text).digest("hex");

/** A device as the web app makes one: a random id, its X25519 identity and a 256-bit seat secret. */
export function newDevice() {
  const deviceId = randomUUID();
  const seatSecret = b64u(randomBytes(32));
  return { deviceId, identity: e2ee.generateIdentity(deviceId), seatSecret, seatSecretHash: sha256Hex(seatSecret), session: null };
}

export function createChat(c, device, chatTtl = "24h") {
  return c.post("/v1/chats", {
    chatTtl,
    deviceId: device.deviceId,
    boxPk: device.identity.boxPk,
    seatSecretHash: device.seatSecretHash,
  });
}

export function hello(sock, code, device, intent = "claim", over = {}) {
  return sock.request(ChatEvents.ClientHello, {
    chatId: code,
    intent,
    seatSecret: device.seatSecret,
    e2eeDevice: { deviceId: device.deviceId, boxPk: device.identity.boxPk },
    e2eeProtocol: E2EE_PROTOCOL,
    ...over,
  });
}

/** The creator's prekey, bundle and invite for one chat (brnr-e2ee README, quick start). */
export function founding(code, creator) {
  const prekey = e2ee.generatePrekey({ conversationId: code, prekeyId: 1 });
  const bundle = e2ee.buildBundle({ device: creator.identity, prekey });
  const invite = e2ee.createInvite({ conversationId: code, bundle, prekey });
  creator.prekey = prekey;
  return { prekey, bundle, invite };
}

/** A canonical MessageV3 body from `from` to `to`. The first one from the joiner founds the session. */
export function encrypt(code, from, to, text, { bundle, invite, ad } = {}) {
  from.session ??= e2ee.initiateSession({
    conversationId: code,
    self: from.identity,
    peerBundle: e2ee.parseBundle(JSON.parse(JSON.stringify(bundle))),
    commitment: invite.commitment,
    psk: invite.psk,
  });
  const r = e2ee.encrypt({
    state: from.session,
    plaintext: new TextEncoder().encode(text),
    ad: { conversationId: code, senderDeviceId: from.deviceId, recipientDeviceId: to.deviceId, ...ad },
  });
  from.session = r.state;
  return e2ee.canonicalJson(r.message);
}

export function decrypt(code, self, from, wire) {
  const message = e2ee.parseMessage(wire);
  self.session ??= e2ee.acceptSession({ conversationId: code, self: self.identity, message, lookupPrekey: () => self.prekey });
  const r = e2ee.decrypt({
    state: self.session,
    message,
    expectedAd: { conversationId: code, senderDeviceId: from.deviceId, recipientDeviceId: self.deviceId },
  });
  self.session = r.state;
  return new TextDecoder().decode(r.plaintext);
}

/** Every persisted file under a directory, recursively. */
export function filesUnder(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? filesUnder(p) : [p];
  });
}

/**
 * The rows of one room's own tables, read straight from its SQLite file. Miniflare's
 * `__miniflare_do_name` table names the room; it and the runtime's `_cf_` tables are left out.
 * Null when the room has no file.
 */
export function roomTables(worker, ref) {
  const dir = join(worker.persistDir, "v3", "do", "brnr-worker-ChatRoom");
  for (const name of readdirSync(dir).filter((f) => f.endsWith(".sqlite") && f !== "metadata.sqlite")) {
    const db = new DatabaseSync(join(dir, name), { readOnly: true });
    try {
      const named = db.prepare("SELECT name FROM __miniflare_do_name").all();
      if (named[0]?.name !== ref) continue;
      const tables = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_\\_miniflare%' ESCAPE '\\' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\'")
        .all()
        .map((t) => t.name);
      return Object.fromEntries(tables.map((t) => [t, db.prepare(`SELECT * FROM "${t}"`).all().map((r) => ({ ...r }))]));
    } finally {
      db.close();
    }
  }
  return null;
}

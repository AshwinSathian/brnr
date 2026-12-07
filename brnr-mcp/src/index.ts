/**
 * brnr-mcp: lets a coding agent ask a person for a secret, or hand one over, through BRNR links
 * (docs/plans/drops/PLAN.md). The secret goes from the person's browser to a file on disk,
 * sealed end to end; it is never in a tool result, so it never enters the model's context.
 *
 * Pending requests are kept on disk, one owner-only file each, so a restart loses nothing; an
 * answer is acked to BRNR only once it is written. Where the client supports URL elicitation, a
 * link goes to the person through the client, never through the model.
 */
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync, constants, existsSync, fchmodSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { DROP_MAX_TEXT, DROP_TTL_MS, DROP_TTL_OPTIONS, noteLink, requestLink, secretHash, type DropTakeDto, type DropTtlOption } from "@brnr/contracts";
import { encryptNote, newDropId, newKeyPair, newSecret, openSealed } from "@brnr/contracts/seal";

const ORIGIN = (process.env.BRNR_ORIGIN ?? "https://chat.brnr.ashwinsathian.com").replace(/\/+$/, "");
const ENV_VAR = /^[A-Za-z_][A-Za-z0-9_]*$/;
const POLL_MS = Number(process.env.BRNR_POLL_MS ?? 10_000);
const MAX_WAIT_S = 600;
/** How long the person gets to accept a link the client shows them. */
const ELICIT_MS = 5 * 60_000;
const ID = /^[A-Za-z0-9_-]{8}$/;

/** A request waiting for its answer. `root` is the working directory it was made in. */
type Pending = { dropId: string; ownerSecret: string; sk: string; root: string; saveTo: string; envVar?: string; label: string; expiresAt: number };

const STATE = process.env.BRNR_MCP_STATE ?? join(process.env.XDG_STATE_HOME ?? join(homedir(), ".local", "state"), "brnr-mcp");
const pendingFile = (id: string) => join(STATE, `${id}.json`);

function putPending(id: string, p: Pending): void {
  mkdirSync(STATE, { recursive: true, mode: 0o700 });
  const fd = openSync(pendingFile(id), constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try {
    writeSync(fd, JSON.stringify(p));
  } finally {
    closeSync(fd);
  }
}

function getPending(id: string): Pending | null {
  if (!ID.test(id)) return null;
  try {
    return JSON.parse(readFileSync(pendingFile(id), "utf8")) as Pending;
  } catch {
    return null;
  }
}

const dropPending = (id: string) => rmSync(pendingFile(id), { force: true });

/** Forgets requests past their expiry: their links are dead and their keys are no use. */
function prunePending(): void {
  let names: string[];
  try {
    names = readdirSync(STATE);
  } catch {
    return;
  }
  for (const name of names) {
    const id = name.replace(/\.json$/, "");
    const p = getPending(id);
    if (!p || p.expiresAt < Date.now()) dropPending(id);
  }
}
/** check_secret calls in flight, so two can't write one answer twice. */
const busy = new Set<string>();

class ApiError extends Error {
  constructor(readonly status: number, readonly code?: string) {
    super(`HTTP_${status}${code ? ` ${code}` : ""}`);
  }
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${ORIGIN}/v1/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  const text = await res.text();
  if (!res.ok) throw new ApiError(res.status, /"code":"([A-Z_]+)"/.exec(text)?.[1]);
  return (text ? JSON.parse(text) : null) as T;
}

/** A path inside the working directory, or an error. Resolves symlinks in the part that exists. */
function inside(path: string): string {
  // .native returns names as stored on disk, so .GIT, other Unicode forms and 8.3 short names of
  // an existing .git resolve to ".git"; a name that doesn't exist yet can only make a new file.
  const root = realpathSync.native(process.cwd());
  const full = resolve(root, path);
  const isGit = (p: string) => p.split(sep).some((part) => part.toLowerCase() === ".git");
  // The path as given first, so every file system refuses it the same way before anything resolves.
  if (isGit(relative(root, full))) throw new Error(`${path} is inside .git; secrets don't go there.`);
  const real = existsSync(full) ? realpathSync.native(full) : resolve(realpathSync.native(dirname(full)), basename(full));
  const rel = relative(root, real);
  if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) throw new Error(`${path} is outside the working directory (${root}).`);
  if (isGit(rel)) throw new Error(`${path} is inside .git; secrets don't go there.`);
  return real;
}

/** A warning when git would commit this file; nothing outside a repository. */
function gitWarning(file: string): string {
  try {
    execFileSync("git", ["check-ignore", "-q", file], { cwd: dirname(file), stdio: "ignore" });
    return "";
  } catch (e) {
    return (e as { status?: number }).status === 1 ? ` Warning: git does not ignore ${relative(process.cwd(), file)}; add it to .gitignore before committing.` : "";
  }
}

/** Bare when plain, else single-quoted: no dotenv loader or shell expands `$` or backticks there. */
function dotenvValue(v: string): string {
  if (/^[A-Za-z0-9_./:@+=-]*$/.test(v)) return v;
  if (/['\r\n]/.test(v)) throw new Error("it holds a single quote or a line break, which a dotenv line can't hold safely; ask again without env_var to save it as its own file");
  return `'${v}'`;
}

/** Writes the value as a new file, or as NAME=value in a dotenv file, replacing a line of that name. */
function save(file: string, value: string, envVar?: string): void {
  let out = value;
  if (envVar) {
    const old = existsSync(file) ? readFileSync(file, "utf8").replace(/\n+$/, "") : "";
    const lines = old ? old.split("\n") : [];
    const line = `${envVar}=${dotenvValue(value)}`;
    const at = lines.findIndex((l) => l.startsWith(`${envVar}=`) || l.startsWith(`export ${envVar}=`));
    if (at >= 0) lines[at] = line;
    else lines.push(line);
    out = lines.join("\n") + "\n";
  }
  // O_NOFOLLOW: a dangling symlink passes inside() but must not carry the write out of the tree.
  // O_EXCL without env_var: a whole-file answer never replaces a file that exists.
  const flags = constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW | (envVar ? 0 : constants.O_EXCL);
  const fd = openSync(file, flags, 0o600);
  try {
    fchmodSync(fd, 0o600);
    writeSync(fd, out);
  } finally {
    closeSync(fd);
  }
}

/** A value from a dotenv file, or the whole file. */
function load(file: string, envVar?: string): string {
  const text = readFileSync(file, "utf8");
  if (!envVar) return text;
  const line = text.split("\n").find((l) => l.startsWith(`${envVar}=`) || l.startsWith(`export ${envVar}=`));
  if (line === undefined) throw new Error(`${envVar} is not set in ${relative(process.cwd(), file)}.`);
  const raw = line.slice(line.indexOf("=") + 1).trim();
  if (raw.startsWith('"')) return JSON.parse(raw) as string;
  if (raw.startsWith("'") && raw.endsWith("'")) return raw.slice(1, -1);
  return raw;
}

const say = (text: string, isError = false) => ({ content: [{ type: "text" as const, text }], ...(isError ? { isError: true } : {}) });

function apiWords(e: unknown): string {
  if (!(e instanceof ApiError)) return `BRNR could not be reached (${(e as Error).message}).`;
  if (e.status === 429) return "BRNR is limiting requests from this address. Wait a minute and try again.";
  if (e.status === 503) return "BRNR has used up today's links. Try again tomorrow.";
  return `BRNR refused: ${e.message}.`;
}

const ttl = z.enum(DROP_TTL_OPTIONS as unknown as [DropTtlOption, ...DropTtlOption[]]).default("10m");

const server = new McpServer({ name: "brnr", version: "0.2.0" });

/**
 * Shows a link to the person through the client (URL elicitation), so it never passes through
 * the model: "shown" once they accept, "declined", "failed" when the client didn't answer, or null
 * when it can't show links.
 */
async function showDirect(url: string, message: string): Promise<"shown" | "declined" | "failed" | null> {
  if (!server.server.getClientCapabilities()?.elicitation?.url) return null;
  try {
    const r = await server.server.elicitInput({ mode: "url", message, url, elicitationId: randomUUID() }, { timeout: ELICIT_MS });
    return r.action === "accept" ? "shown" : "declined";
  } catch {
    return "failed";
  }
}

const closeDrop = (dropId: string, ownerSecret: string) => post("drops/manage", { dropId, ownerSecret, op: "close" }).catch(() => undefined);

server.registerTool(
  "request_secret",
  {
    title: "Ask a person for a secret",
    description:
      "Makes a one-time BRNR link that asks a person for a secret (an API key, a password). Where the client can, the " +
      "link is shown to the user directly; otherwise give them the link. They open it in a browser and paste the secret " +
      "there. Then call check_secret: the answer is decrypted here and written to save_to, inside the working directory. " +
      "The secret is never returned to you. Ask for a secret this way instead of asking the user to paste it into the chat.",
    inputSchema: {
      label: z.string().min(1).max(80).describe("What you are asking for, shown to the person, e.g. 'Stripe test key'."),
      save_to: z.string().min(1).describe("File to write the secret to, relative to the working directory, e.g. '.env.local'."),
      env_var: z.string().regex(ENV_VAR).optional().describe("Write NAME=value into save_to as a dotenv line, keeping its other lines."),
      ttl,
    },
    annotations: { openWorldHint: true },
  },
  async ({ label, save_to, env_var, ttl: life }) => {
    let file: string;
    try {
      file = inside(save_to);
    } catch (e) {
      return say((e as Error).message, true);
    }
    if (!env_var && existsSync(file)) return say(`${save_to} exists. Name a new file, or pass env_var to set one line in it.`, true);
    const { sk, pk } = newKeyPair();
    const dropId = newDropId();
    const ownerSecret = newSecret();
    try {
      await post("drops", { kind: "request", dropId, ownerSecretHash: await secretHash(ownerSecret), ttl: life });
    } catch (e) {
      return say(apiWords(e), true);
    }
    const id = dropId.slice(0, 8);
    const root = realpathSync.native(process.cwd());
    putPending(id, { dropId, ownerSecret, sk, root, saveTo: file, ...(env_var ? { envVar: env_var } : {}), label, expiresAt: Date.now() + DROP_TTL_MS[life] });
    const link = requestLink(ORIGIN, dropId, pk, label);
    const shown = await showDirect(link, `Open this BRNR link to send "${label}". It works once, for ${life}.`);
    if (shown === "declined") {
      dropPending(id);
      await closeDrop(dropId, ownerSecret);
      return say(`The user declined the link for "${label}"; the request is closed. Ask them how they'd like to share it.`, true);
    }
    const next = `Then call check_secret with id "${id}". Only the person with the link can answer, once.`;
    if (shown === "shown") return say(`Request ${id} is open for ${life}, and the user has the link. ${next}`);
    return say(`Request ${id} is open for ${life}. Give the user this link to open in their browser:\n${link}\n${next}`);
  },
);

server.registerTool(
  "check_secret",
  {
    title: "Wait for a requested secret",
    description:
      "Checks a request made by request_secret, waiting up to wait_seconds for the answer. When it arrives, it is " +
      "written to the request's file and this says where; the value itself is never returned. If it could not be " +
      "written there, the answer is kept: call again with save_to (and env_var, if wanted) to write it elsewhere.",
    inputSchema: {
      id: z.string().min(1).describe("The id request_secret returned."),
      wait_seconds: z.number().int().min(0).max(MAX_WAIT_S).default(120).describe("How long to wait for the answer."),
      save_to: z.string().min(1).optional().describe("Write the answer here instead, relative to the working directory."),
      env_var: z.string().regex(ENV_VAR).optional().describe("With save_to: write NAME=value as a dotenv line."),
    },
    annotations: { openWorldHint: true },
  },
  async ({ id, wait_seconds, save_to, env_var }) => {
    prunePending();
    const p = getPending(id);
    if (!p) return say(`No open request ${id}. It was answered, expired, or never made here; make a new one if you still need it.`, true);
    const here = realpathSync.native(process.cwd());
    if (p.root !== here) return say(`Request ${id} was made in ${p.root}; check it from there.`, true);
    if (busy.has(id)) return say(`Request ${id} is already being checked.`, true);
    let target = p.saveTo;
    let envVar = p.envVar;
    if (save_to) {
      try {
        target = inside(save_to);
      } catch (e) {
        return say((e as Error).message, true);
      }
      envVar = env_var;
      if (!envVar && existsSync(target)) return say(`${save_to} exists. Name a new file, or pass env_var to set one line in it.`, true);
    }
    busy.add(id);
    try {
      return await waitFor(id, p, target, envVar, wait_seconds);
    } finally {
      busy.delete(id);
    }
  },
);

async function waitFor(id: string, p: Pending, target: string, envVar: string | undefined, waitSeconds: number) {
  const deadline = Date.now() + waitSeconds * 1000;
  const owner = { dropId: p.dropId, ownerSecret: p.ownerSecret };
  let delay = POLL_MS;
  for (;;) {
    let take: DropTakeDto;
    try {
      // keep: the answer stays on BRNR until it is written here and acked, so nothing is lost.
      take = await post<DropTakeDto>("drops/take", { ...owner, keep: true });
      delay = POLL_MS;
    } catch (e) {
      // With the right owner secret, the Worker's 403 means the request no longer exists.
      if (e instanceof ApiError && (e.status === 410 || e.status === 403)) {
        dropPending(id);
        return say(`Request ${id} expired before anyone answered. Make a new one if you still need it.`, true);
      }
      if (!(e instanceof ApiError && e.status === 429)) return say(apiWords(e), true);
      delay = Math.min(delay * 2, 60_000);
      take = { state: "open", expiresAt: 0, items: [] };
    }
    const item = take.items[0];
    if (item) {
      const ack = () => post("drops/take", { ...owner, ack: [item.id] }).catch(() => undefined);
      const text = openSealed(p.sk, item.sealed, { kind: "request", dropId: p.dropId });
      if (text === null) {
        // Someone else's answer spent the link; it can't be answered again.
        dropPending(id);
        await ack();
        return say(`The answer to ${id} could not be opened; it was not written. Ask again with a new link.`, true);
      }
      const where = relative(process.cwd(), target);
      try {
        save(inside(target), text, envVar);
      } catch (e) {
        return say(`The answer arrived but could not be written to ${where}: ${(e as Error).message}. It is kept; call check_secret with save_to to write it elsewhere.`, true);
      }
      dropPending(id);
      await ack();
      return say(`Saved the answer to "${p.label}" to ${where}${envVar ? ` as ${envVar}` : ""} (mode 600).${gitWarning(target)}`);
    }
    if (take.state === "done") {
      dropPending(id);
      return say(`Request ${id} was already taken and is closed.`, true);
    }
    if (Date.now() + delay > deadline) return say(`No answer to ${id} yet. Call check_secret again to keep waiting.`);
    await new Promise((r) => setTimeout(r, delay));
  }
}

server.registerTool(
  "send_secret",
  {
    title: "Hand a secret to a person",
    description:
      "Reads a secret from a file in the working directory (or one NAME from a dotenv file) and makes a BRNR note " +
      "link that shows it once, then burns. Where the client can, the link goes to the user directly and you never " +
      "see it; otherwise give the link to the user. The value is never returned to you, but the link itself opens it " +
      "once: pass it only to the user.",
    inputSchema: {
      from_file: z.string().min(1).describe("File to read, relative to the working directory."),
      env_var: z.string().regex(ENV_VAR).optional().describe("Send only this NAME's value from a dotenv file."),
      ttl,
    },
    annotations: { openWorldHint: true },
  },
  async ({ from_file, env_var, ttl: life }) => {
    let text: string;
    try {
      text = load(inside(from_file), env_var);
    } catch (e) {
      return say((e as Error).message, true);
    }
    if (!text) return say("That value is empty; nothing was sent.", true);
    if (text.length > DROP_MAX_TEXT) return say(`That is over ${DROP_MAX_TEXT} characters; a note can't hold it.`, true);
    const dropId = newDropId();
    const ownerSecret = newSecret();
    const { key, ciphertext } = encryptNote(text, dropId);
    try {
      await post("drops", { kind: "note", dropId, ownerSecretHash: await secretHash(ownerSecret), ttl: life, note: ciphertext });
    } catch (e) {
      return say(apiWords(e), true);
    }
    const link = noteLink(ORIGIN, dropId, key);
    const what = env_var ?? basename(from_file);
    const shown = await showDirect(link, `Open this BRNR link to see ${what}. It shows once, then burns; unread, it expires in ${life}.`);
    if (shown === "shown") return say(`The user has the link to ${what}; you were not given it. It shows once, then it is gone; unread, it expires in ${life}.`);
    if (shown === "declined" || shown === "failed") {
      // A client that can show links but didn't: the link isn't handed to the model instead.
      await closeDrop(dropId, ownerSecret);
      return say(`The user ${shown === "declined" ? "declined" : "didn't open"} the link to ${what}; the note is deleted unread.`, true);
    }
    return say(`Give the user this link. It shows the secret once, then it is gone; unread, it expires in ${life}:\n${link}`);
  },
);

prunePending();
await server.connect(new StdioServerTransport());

/**
 * BRNR's backend Worker (docs/plans/cf-backend/PLAN.md). It validates requests, derives a chat's
 * room from its code, and hands the request to that room. Chat codes arrive only in POST bodies
 * and hello frames, never in a URL (D5). Every path the plan doesn't name returns 404.
 */
import {
  BOX_PK_REGEX,
  CHAT_ID_ALPHABET,
  CHAT_ID_LENGTH,
  CHAT_ID_REGEX,
  CHAT_TTL_OPTIONS,
  MAX_MESSAGE_BODY_LEN,
  REPORT_CATEGORIES,
  REPORT_MAX_MESSAGES,
  REPORT_MAX_PAYLOAD_BYTES,
  REPORT_MAX_SEALED_CHARS,
  REPORT_NOTE_MAX_LEN,
  ROOM_REF_REGEX,
  SEAT_SECRET_HASH_REGEX,
  SEAT_SECRET_REGEX,
  reportPayloadBytes,
  roomRef,
  DROP_ID_REGEX,
  DROP_KINDS,
  DROP_MAX_SEALED_CHARS,
  DROP_SECRET_REGEX,
  DROP_TTL_OPTIONS,
  dropHasTtl,
  DROP_TAKE_MANY_MAX,
  DROP_ITEM_ID_REGEX,
  ALIAS_MAX_PENDING,
  type DropTakeManyEntry,
  type DropTakeOptions,
  dropRef,
  isPushEndpoint,
  secretHash,
  type CreateChatResponseDto,
  type DropKind,
  type DropManageOp,
  type DropTtlOption,
  type ReportedItemVerdict,
  type ReportResponseDto,
} from "@brnr/contracts";
import { ipKey, missingIp, withoutIp } from "./limits";
import { isSealKey, seal } from "./seal";
import type { DropRefusal } from "./drop";
import { pushAll, vapidFrom } from "./push";

export { ChatRoom } from "./room";
export { Quota } from "./quota";
export { ReportInbox } from "./reports";
export { Drop } from "./drop";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROOM_SOCKET = /^\/v1\/rooms\/([^/]+)\/ws$/;
const REST_PATHS = new Set(["/v1/chats", "/v1/chats/availability", "/v1/chats/block", "/v1/chats/reports"]);
const DROP_PATHS = new Set(["/v1/drops", "/v1/drops/status", "/v1/drops/put", "/v1/drops/knock", "/v1/drops/take", "/v1/drops/read", "/v1/drops/manage", "/v1/drops/save", "/v1/drops/take-many"]);
const ADMIN_REPORTS = "/v1/admin/reports";
/** REST bodies are small; anything bigger is refused before it is parsed. */
const MAX_BODY_BYTES = 16 * 1024;
/** A report carries up to 20 disclosed messages of up to 16 KiB each, plus their plaintext. */
const MAX_REPORT_BODY_BYTES = 512 * 1024;
const MESSAGE_KEY_REGEX = /^[A-Za-z0-9_-]{43}$/;

/** Test-only vars come from `wrangler dev --var`; scripts/guards.mjs keeps both out of wrangler.jsonc. */
type WorkerEnv = Env & {
  TEST_HOOKS?: string;
  TEST_LIMITS?: string;
  REPORT_ADMIN_TOKEN?: string;
  /** The managed widget's secret: the checkbox, shown only when the invisible check fails. */
  TURNSTILE_SECRET?: string;
  /** The invisible widget's secret: the check most people pass without seeing anything. */
  TURNSTILE_SECRET_INVISIBLE?: string;
  /** Contact-link pushes (VAPID, RFC 8292). Without all three, knocks are kept but nobody is pushed. */
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
  /** TEST_HOOKS only: a push endpoint prefix allowed besides the real push services. */
  TEST_PUSH_PREFIX?: string;
};

const json = (data: unknown, status = 200) => Response.json(data, { status });
const notFound = () => new Response(null, { status: 404 });

/** 12 Crockford base32 characters. 256 is a multiple of 32, so `byte & 31` is unbiased. */
function newChatCode(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(CHAT_ID_LENGTH)), (b) => CHAT_ID_ALPHABET[b & 31]).join("");
}

function allowedOrigins(env: Env): string[] {
  return env.ALLOWED_ORIGINS.split(",").map((o) => o.trim()).filter(Boolean);
}

async function roomFor(env: Env, code: string): Promise<DurableObjectStub> {
  return env.ROOM.get(env.ROOM.idFromName(await roomRef(code)));
}

/** A JSON object body, or null. */
async function readBody(request: Request, max = MAX_BODY_BYTES): Promise<Record<string, unknown> | null> {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return null;
  if (Number(request.headers.get("content-length") ?? 0) > max || !request.body) return null;
  // Counted as it arrives, so a body without Content-Length can't grow past the cap in memory.
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    bytes.set(c, at);
    at += c.byteLength;
  }
  try {
    const v: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** POST to a room's internal endpoint. The code rides in the body, never the URL. */
function roomPost(stub: DurableObjectStub, path: string, body: unknown): Promise<Response> {
  return stub.fetch(`https://room${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

/**
 * A new chat needs a Turnstile token for the action "create" from one of TURNSTILE_HOSTNAMES
 * (adversarial review W3): without it, one script could spend the day's DAILY_CHAT_CAP for
 * everyone. The app tries the invisible widget first and shows the managed one (a checkbox) only
 * when that fails; `widget` says which issued the token, since each has its own secret. The
 * client's IP isn't sent (remoteip is optional) and nothing from the answer is kept. Any failure,
 * Cloudflare's included, refuses: the cap is what it protects. TURNSTILE "off" is for local stacks
 * only; scripts/guards.mjs holds production to "on".
 */
async function human(token: unknown, widget: unknown, env: WorkerEnv): Promise<boolean> {
  if ((env.TURNSTILE as string) === "off") return true;
  const hosts = env.TURNSTILE_HOSTNAMES.split(",").map((h) => h.trim()).filter(Boolean);
  const secret = widget === "invisible" ? env.TURNSTILE_SECRET_INVISIBLE : widget === undefined || widget === "managed" ? env.TURNSTILE_SECRET : undefined;
  if (typeof token !== "string" || token.length === 0 || token.length > 2048 || !secret || hosts.length === 0) return false;
  try {
    const r = await fetch(SITEVERIFY, {
      method: "POST",
      body: new URLSearchParams({ secret, response: token }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!r.ok) return false;
    const v = (await r.json()) as { success?: unknown; action?: unknown; hostname?: unknown };
    return v.success === true && v.action === "create" && typeof v.hostname === "string" && hosts.includes(v.hostname);
  } catch {
    return false;
  }
}

/** The Quota object, which counts new chats a UTC day. */
const quota = (env: Env) => env.QUOTA.get(env.QUOTA.idFromName("global"));

async function createChat(request: Request, env: WorkerEnv): Promise<Response> {
  const b = await readBody(request);
  if (
    !b ||
    !(CHAT_TTL_OPTIONS as readonly unknown[]).includes(b.chatTtl) ||
    typeof b.deviceId !== "string" ||
    !UUID_REGEX.test(b.deviceId) ||
    typeof b.boxPk !== "string" ||
    !BOX_PK_REGEX.test(b.boxPk) ||
    typeof b.seatSecretHash !== "string" ||
    !SEAT_SECRET_HASH_REGEX.test(b.seatSecretHash)
  )
    return json({ error: "bad request" }, 400);
  if (!(await human(b.turnstile, b.turnstileWidget, env))) return json({ code: "CHALLENGE" }, 403);
  // Past the day's cap, no new chat until the next UTC day; open chats keep working.
  if (!(await quota(env).take(Number(env.DAILY_CHAT_CAP)))) return json({ code: "BUSY" }, 503);
  for (let attempt = 0; attempt < 3; attempt++) {
    const code = newChatCode();
    const r = await roomPost(await roomFor(env, code), "/create", {
      code,
      chatTtl: b.chatTtl,
      deviceId: b.deviceId,
      boxPk: b.boxPk,
      seatSecretHash: b.seatSecretHash,
    });
    if (r.status === 409) continue;
    if (!r.ok) return json({ error: "internal" }, 500);
    const { chatEndsAt } = (await r.json()) as { chatEndsAt: number };
    return json({ code, chatEndsAt } satisfies CreateChatResponseDto, 201);
  }
  return json({ error: "no free chat code" }, 500);
}

async function availability(request: Request, env: Env): Promise<Response> {
  const b = await readBody(request);
  if (!b || typeof b.code !== "string" || !CHAT_ID_REGEX.test(b.code)) return json({ error: "bad request" }, 400);
  return roomPost(await roomFor(env, b.code), "/lookup", { code: b.code });
}

/** The seat whose secret this is ends the chat for both seats ("frozen"). The room checks the secret. */
async function block(request: Request, env: Env): Promise<Response> {
  const b = await readBody(request);
  if (!b || typeof b.code !== "string" || !CHAT_ID_REGEX.test(b.code) || typeof b.seatSecret !== "string" || !SEAT_SECRET_REGEX.test(b.seatSecret))
    return json({ error: "bad request" }, 400);
  return roomPost(await roomFor(env, b.code), "/block", { code: b.code, seatSecret: b.seatSecret });
}

const inbox = (env: Env) => env.REPORTS.get(env.REPORTS.idFromName("global"));

/** One disclosed message as the contracts describe it (ReportDisclosureItem); the room judges it. */
function isDisclosureItem(v: unknown): boolean {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
  const m = v as Record<string, unknown>;
  return (
    typeof m.envelopeId === "string" &&
    m.envelopeId.length <= 64 &&
    typeof m.message === "object" &&
    m.message !== null &&
    typeof m.messageKey === "string" &&
    MESSAGE_KEY_REGEX.test(m.messageKey) &&
    typeof m.plaintext === "string" &&
    m.plaintext.length <= MAX_MESSAGE_BODY_LEN
  );
}

/**
 * The room verifies the reporter's seat and judges the items, charging the chat 2 units; the
 * Worker seals the verdicts, the chat code and the note to the reviewer's key and stores only that
 * in ReportInbox. The reporter hears the verdicts without plaintext, as today.
 */
async function report(request: Request, env: Env): Promise<Response> {
  const b = await readBody(request, MAX_REPORT_BODY_BYTES);
  if (
    !b ||
    typeof b.code !== "string" ||
    !CHAT_ID_REGEX.test(b.code) ||
    typeof b.seatSecret !== "string" ||
    !SEAT_SECRET_REGEX.test(b.seatSecret) ||
    !(REPORT_CATEGORIES as readonly unknown[]).includes(b.category) ||
    !Array.isArray(b.items) ||
    b.items.length < 1 ||
    b.items.length > REPORT_MAX_MESSAGES ||
    !b.items.every(isDisclosureItem) ||
    (b.note !== undefined && (typeof b.note !== "string" || b.note.length > REPORT_NOTE_MAX_LEN))
  )
    return json({ error: "bad request" }, 400);
  // Without the reviewer's key nothing could be read; refuse before the chat is charged.
  if (!isSealKey(env.REPORT_PUBLIC_KEY)) return json({ code: "UNAVAILABLE" }, 503);
  // One that couldn't be kept is refused before the room spends one of the seat's reports on it.
  const items = b.items as { envelopeId: string; plaintext: string }[];
  const note = b.note as string | undefined;
  if (reportPayloadBytes({ code: b.code, category: b.category as string, items, note }) > REPORT_MAX_PAYLOAD_BYTES)
    return json({ code: "TOO_LARGE" }, 413);
  const r = await roomPost(await roomFor(env, b.code), "/report", { code: b.code, seatSecret: b.seatSecret, items: b.items });
  if (r.status === 403) return json({ code: "FORBIDDEN" }, 403);
  // The seat's own reports are used up; the per-IP limit says RATE_LIMITED.
  if (r.status === 429) return json({ code: "REPORT_LIMIT" }, 429);
  if (!r.ok) return json({ error: "internal" }, 500);
  const { items: verdicts } = (await r.json()) as { items: ReportedItemVerdict[] };
  const sealed = await seal(
    env.REPORT_PUBLIC_KEY,
    JSON.stringify({
      code: b.code,
      reportedAt: new Date().toISOString(),
      category: b.category,
      items: verdicts,
      ...(note ? { note } : {}),
    }),
  );
  // Can't happen after the bound above; kept so the inbox's limit never rests on arithmetic alone.
  if (sealed.length > REPORT_MAX_SEALED_CHARS) return json({ code: "TOO_LARGE" }, 413);
  const reportId = crypto.randomUUID();
  if (!(await inbox(env).put(reportId, sealed))) return json({ code: "BUSY" }, 503);
  return json(
    {
      ok: true,
      reportId,
      items: verdicts.map(({ envelopeId, verified, senderSeat }) => ({ envelopeId, verified, senderSeat })),
    } satisfies ReportResponseDto,
    201,
  );
}

/**
 * The bearer token against REPORT_ADMIN_TOKEN, in constant time: both are hashed to 32 bytes
 * first, so neither length nor content leaks. An unset or short token matches nothing.
 */
async function isAdmin(request: Request, env: WorkerEnv): Promise<boolean> {
  const expected = env.REPORT_ADMIN_TOKEN ?? "";
  const given = /^Bearer (.+)$/.exec(request.headers.get("authorization") ?? "")?.[1] ?? "";
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(given)),
    crypto.subtle.digest("SHA-256", enc.encode(expected)),
  ]);
  return crypto.subtle.timingSafeEqual(a, b) && expected.length >= 32;
}

/** GET lists sealed reports a page at a time (`after` an id); DELETE removes up to 100 (`id`, repeated). */
async function adminReports(request: Request, env: WorkerEnv): Promise<Response> {
  if (!(await isAdmin(request, env))) return new Response(null, { status: 401 });
  const params = new URL(request.url).searchParams;
  if (request.method === "GET") {
    const after = params.get("after") ?? "";
    if (after && !UUID_REGEX.test(after)) return json({ error: "bad request" }, 400);
    return json(await inbox(env).list(after));
  }
  const ids = params.getAll("id");
  if (ids.length < 1 || ids.length > 100 || !ids.every((id) => UUID_REGEX.test(id))) return json({ error: "bad request" }, 400);
  return json({ deleted: await inbox(env).delete(ids) });
}

// ── Drops (docs/plans/drops/PLAN.md) ─────────────────────────────────────────

const SEALED_REGEX = /^[A-Za-z0-9_-]+$/;
const isSealed = (v: unknown): v is string => typeof v === "string" && v.length <= DROP_MAX_SEALED_CHARS && SEALED_REGEX.test(v);
const isDropId = (v: unknown): v is string => typeof v === "string" && DROP_ID_REGEX.test(v);
const isDropSecret = (v: unknown): v is string => typeof v === "string" && DROP_SECRET_REGEX.test(v);

async function dropFor(env: Env, dropId: string) {
  return env.DROP.get(env.DROP.idFromName(await dropRef(dropId)));
}

/** The day's cap on new drops, its own count in the Quota class (the chats' stays "global"). */
const dropQuota = (env: Env) => env.QUOTA.get(env.QUOTA.idFromName("drops"));

const DROP_STATUS: Record<DropRefusal, number> = { GONE: 410, FORBIDDEN: 403, FULL: 409, PAUSED: 409, TOO_MANY: 429, WRONG_KIND: 409 };
const dropRefusal = (code: DropRefusal) => json({ code }, DROP_STATUS[code]);

function pushEndpointOk(endpoint: unknown, env: WorkerEnv): endpoint is string {
  if (isPushEndpoint(endpoint)) return true;
  const prefix = env.TEST_HOOKS === "1" ? env.TEST_PUSH_PREFIX : undefined;
  return !!prefix && typeof endpoint === "string" && endpoint.length <= 1024 && endpoint.startsWith(prefix);
}

/**
 * POST /v1/drops. No Turnstile: an agent can't solve one. RL_DROP (2 a minute per IP) keeps one
 * address from using up the day's cap; the cap bounds the cost. A note brings its ciphertext; the drop id is the client's, random.
 */
async function createDrop(request: Request, env: WorkerEnv): Promise<Response> {
  const b = await readBody(request);
  const kind = b?.kind as DropKind;
  if (
    !b ||
    !(DROP_KINDS as readonly unknown[]).includes(kind) ||
    !isDropId(b.dropId) ||
    typeof b.ownerSecretHash !== "string" ||
    !SEAT_SECRET_HASH_REGEX.test(b.ownerSecretHash) ||
    (dropHasTtl(kind) ? !(DROP_TTL_OPTIONS as readonly unknown[]).includes(b.ttl) : b.ttl !== undefined) ||
    (kind === "note" ? !isSealed(b.note) : b.note !== undefined)
  )
    return json({ error: "bad request" }, 400);
  // ipKey can't be null here: the fetch handler refused that request already.
  const limitsOff = env.TEST_HOOKS === "1" && env.TEST_LIMITS === "off";
  if (!limitsOff && !(await env.RL_DROP.limit({ key: ipKey(request) ?? "" })).success) return json({ code: "RATE_LIMITED" }, 429);
  if (!(await dropQuota(env).take(Number(env.DAILY_DROP_CAP)))) return json({ code: "BUSY" }, 503);
  const created = await (await dropFor(env, b.dropId)).create({
    kind,
    ownerHash: b.ownerSecretHash,
    ...(dropHasTtl(kind) ? { ttl: b.ttl as DropTtlOption } : {}),
    ...(kind === "note" ? { note: b.note as string } : {}),
  });
  return created ? json({ ok: true }, 201) : json({ code: "EXISTS" }, 409);
}

async function dropStatus(request: Request, env: Env): Promise<Response> {
  const b = await readBody(request);
  if (!b || !isDropId(b.dropId)) return json({ error: "bad request" }, 400);
  const status = await (await dropFor(env, b.dropId)).status();
  return status ? json(status) : dropRefusal("GONE");
}

/** A request's one answer, sealed to the link's key. */
async function dropPut(request: Request, env: Env): Promise<Response> {
  const b = await readBody(request);
  if (!b || !isDropId(b.dropId) || !isSealed(b.sealed)) return json({ error: "bad request" }, 400);
  const r = await (await dropFor(env, b.dropId)).put(b.sealed);
  return r.ok ? json({ ok: true }, 201) : dropRefusal(r.code);
}

/**
 * A contact-link knock: the visitor's new chat's invite, sealed to the link's key. The drop
 * checks it can take one, the room checks the creator's seat secret and spends the chat's one
 * knock, then the drop stores it and its owner's devices are pushed.
 */
async function dropKnock(request: Request, env: WorkerEnv): Promise<Response> {
  const b = await readBody(request);
  if (!b || !isDropId(b.dropId) || !isSealed(b.sealed) || typeof b.code !== "string" || !CHAT_ID_REGEX.test(b.code) || typeof b.seatSecret !== "string" || !SEAT_SECRET_REGEX.test(b.seatSecret))
    return json({ error: "bad request" }, 400);
  const drop = await dropFor(env, b.dropId);
  const can = await drop.canKnock();
  if (!can.ok) return dropRefusal(can.code);
  const room = await roomPost(await roomFor(env, b.code), "/knock", { code: b.code, seatSecret: b.seatSecret });
  if (!room.ok) return json(await room.json().catch(() => ({ code: "FORBIDDEN" })), room.status === 403 ? 403 : 409);
  const r = await drop.knock(b.sealed);
  if (!r.ok) return dropRefusal(r.code);
  const vapid = vapidFrom(env);
  if (vapid && r.value.length > 0) for (const gone of await pushAll(vapid, r.value)) await drop.forgetEndpoint(gone);
  return json({ ok: true }, 201);
}

/** A take's keep and ack, or null when malformed. */
function takeOptions(b: { keep?: unknown; ack?: unknown }): DropTakeOptions | null {
  if (b.keep !== undefined && typeof b.keep !== "boolean") return null;
  if (b.ack !== undefined && !(Array.isArray(b.ack) && b.ack.length <= ALIAS_MAX_PENDING && b.ack.every((id) => typeof id === "string" && DROP_ITEM_ID_REGEX.test(id)))) return null;
  return { ...(b.keep ? { keep: true } : {}), ...(b.ack ? { ack: b.ack as string[] } : {}) };
}

async function dropTake(request: Request, env: Env): Promise<Response> {
  const b = await readBody(request);
  const opts = b && takeOptions(b);
  if (!b || !opts || !isDropId(b.dropId) || !isDropSecret(b.ownerSecret)) return json({ error: "bad request" }, 400);
  const r = await (await dropFor(env, b.dropId)).take(await secretHash(b.ownerSecret), opts);
  return r.ok ? json(r.value) : dropRefusal(r.code);
}

/**
 * Up to 20 drops' takes in one request, so a browser with many contact links stays inside the
 * per-IP limit. Each answer is what a single take would give, as a status for refusals.
 */
async function dropTakeMany(request: Request, env: Env): Promise<Response> {
  const b = await readBody(request);
  const drops = b?.drops;
  if (!Array.isArray(drops) || drops.length === 0 || drops.length > DROP_TAKE_MANY_MAX) return json({ error: "bad request" }, 400);
  const asked: { dropId: string; ownerSecret: string; opts: DropTakeOptions }[] = [];
  for (const d of drops as { dropId?: unknown; ownerSecret?: unknown; keep?: unknown; ack?: unknown }[]) {
    const opts = d && takeOptions(d);
    if (!d || !opts || !isDropId(d.dropId) || !isDropSecret(d.ownerSecret)) return json({ error: "bad request" }, 400);
    asked.push({ dropId: d.dropId, ownerSecret: d.ownerSecret, opts });
  }
  const out: DropTakeManyEntry[] = await Promise.all(
    asked.map(async ({ dropId, ownerSecret, opts }) => {
      // One drop failing must not fail the rest: their items are already handed over.
      try {
        const r = await (await dropFor(env, dropId)).take(await secretHash(ownerSecret), opts);
        return r.ok ? { dropId, ok: true as const, take: r.value } : { dropId, ok: false as const, status: DROP_STATUS[r.code] };
      } catch {
        return { dropId, ok: false as const, status: 503 };
      }
    }),
  );
  return json({ drops: out });
}

/** A note's ciphertext, once. */
async function dropRead(request: Request, env: Env): Promise<Response> {
  const b = await readBody(request);
  if (!b || !isDropId(b.dropId)) return json({ error: "bad request" }, 400);
  const r = await (await dropFor(env, b.dropId)).read();
  return r.ok ? json({ note: r.value }) : dropRefusal(r.code);
}

/** A vault's backup (docs/plans/drops/PLAN.md, "Passkey backup"): sealed by its owner, replaced whole. */
async function dropSave(request: Request, env: Env): Promise<Response> {
  const b = await readBody(request);
  if (!b || !isDropId(b.dropId) || !isDropSecret(b.ownerSecret) || !isSealed(b.sealed)) return json({ error: "bad request" }, 400);
  const r = await (await dropFor(env, b.dropId)).save(await secretHash(b.ownerSecret), b.sealed);
  return r.ok ? json(r.value) : dropRefusal(r.code);
}

const MANAGE_OPS: readonly DropManageOp[] = ["pause", "resume", "close", "subscribe", "unsubscribe"];

async function dropManage(request: Request, env: WorkerEnv): Promise<Response> {
  const b = await readBody(request);
  const op = b?.op as DropManageOp;
  const needsEndpoint = op === "subscribe" || op === "unsubscribe";
  if (!b || !isDropId(b.dropId) || !isDropSecret(b.ownerSecret) || !MANAGE_OPS.includes(op) || (needsEndpoint ? !pushEndpointOk(b.endpoint, env) : b.endpoint !== undefined))
    return json({ error: "bad request" }, 400);
  if (op === "subscribe" && !vapidFrom(env)) return json({ code: "UNAVAILABLE" }, 503);
  const r = await (await dropFor(env, b.dropId)).manage(await secretHash(b.ownerSecret), op, needsEndpoint ? (b.endpoint as string) : undefined);
  return r.ok ? json(r.value) : dropRefusal(r.code);
}

/** The public half of the VAPID key, for PushManager.subscribe; 404 while push is off. */
function vapidKey(env: WorkerEnv): Response {
  const v = vapidFrom(env);
  return v ? json({ publicKey: v.publicKey }) : notFound();
}

/**
 * TEST_HOOKS only: /__test/room moves a room's clock, runs its alarm, or reports its state and
 * metrics; /__test/quota moves Quota's clock or reports its days; /__test/reports moves
 * ReportInbox's clock, runs its alarm, fills it, or reports its rows.
 */
async function testHook(request: Request, env: Env, path: string): Promise<Response> {
  const b = await readBody(request);
  if (!b || typeof b.op !== "string") return json({ error: "bad request" }, 400);
  if (path === "/__test/reports")
    return json(
      await inbox(env).test(b.op, { offsetMs: b.offsetMs as number | undefined, n: b.n as number | undefined, sealed: b.sealed as string | undefined }),
    );
  if (path === "/__test/quota") return json(await quota(env).test(b.op, b.offsetMs as number | undefined));
  if (path === "/__test/drop") {
    if (!isDropId(b.dropId)) return json({ error: "bad request" }, 400);
    return json(await (await dropFor(env, b.dropId)).test(b.op, b.offsetMs as number | undefined));
  }
  if (typeof b.code !== "string" || !CHAT_ID_REGEX.test(b.code)) return json({ error: "bad request" }, 400);
  return roomPost(await roomFor(env, b.code), "/__test", b);
}

async function socket(request: Request, env: Env, ref: string): Promise<Response> {
  if (request.method !== "GET" || request.headers.get("upgrade")?.toLowerCase() !== "websocket")
    return new Response(null, { status: 426 });
  if (!ROOM_REF_REGEX.test(ref)) return notFound();
  if (!allowedOrigins(env).includes(request.headers.get("origin") ?? "")) return new Response(null, { status: 403 });
  return env.ROOM.get(env.ROOM.idFromName(ref)).fetch(withoutIp(request));
}

export default {
  async fetch(request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    if (path === "/v1/health" && request.method === "GET") return json({ status: "ok" });
    if (path === "/v1/push/key" && request.method === "GET") return vapidKey(env);
    if (path === "/__brnr/status" && request.method === "GET")
      return json({ up: true, checkedAt: new Date().toISOString() });

    const sock = ROOM_SOCKET.exec(path);
    const rest = request.method === "POST" && (REST_PATHS.has(path) || DROP_PATHS.has(path));
    if (request.method === "POST" && /^\/__test\/(room|quota|reports|drop)$/.test(path) && env.TEST_HOOKS === "1")
      return testHook(request, env, path);
    const admin = path === ADMIN_REPORTS && (request.method === "GET" || request.method === "DELETE");
    if (!sock && !rest && !admin) return notFound();
    // Every request that reaches a Durable Object counts toward its IP's 10 a minute (Auth decision).
    const key = ipKey(request);
    if (key === null) return missingIp();
    const limitsOff = env.TEST_HOOKS === "1" && env.TEST_LIMITS === "off";
    if (!limitsOff && !(await env.RL_ROOM.limit({ key })).success) return json({ code: "RATE_LIMITED" }, 429);
    if (sock) return socket(request, env, sock[1] ?? "");
    if (path === "/v1/chats") return createChat(request, env);
    if (path === "/v1/chats/block") return block(request, env);
    if (path === "/v1/chats/reports") return report(request, env);
    if (path === "/v1/drops") return createDrop(request, env);
    if (path === "/v1/drops/status") return dropStatus(request, env);
    if (path === "/v1/drops/put") return dropPut(request, env);
    if (path === "/v1/drops/knock") return dropKnock(request, env);
    if (path === "/v1/drops/take") return dropTake(request, env);
    if (path === "/v1/drops/take-many") return dropTakeMany(request, env);
    if (path === "/v1/drops/read") return dropRead(request, env);
    if (path === "/v1/drops/manage") return dropManage(request, env);
    if (path === "/v1/drops/save") return dropSave(request, env);
    if (admin) return adminReports(request, env);
    return availability(request, env);
  },
} satisfies ExportedHandler<Env>;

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
  ROOM_REF_REGEX,
  SEAT_SECRET_HASH_REGEX,
  SEAT_SECRET_REGEX,
  roomRef,
  type CreateChatResponseDto,
} from "@brnr/contracts";
import { ipKey, missingIp, withoutIp } from "./limits";

export { ChatRoom } from "./room";
export { Quota } from "./quota";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROOM_SOCKET = /^\/v1\/rooms\/([^/]+)\/ws$/;
const REST_PATHS = new Set(["/v1/chats", "/v1/chats/availability", "/v1/chats/block"]);
/** REST bodies are small; anything bigger is refused before it is parsed. */
const MAX_BODY_BYTES = 16 * 1024;

/** Test-only vars come from `wrangler dev --var`; scripts/guards.mjs keeps both out of wrangler.jsonc. */
type WorkerEnv = Env & { TEST_HOOKS?: string; TEST_LIMITS?: string };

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
async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return null;
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES || !request.body) return null;
  // Counted as it arrives, so a body without Content-Length can't grow past the cap in memory.
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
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

/** The Quota object, which counts new chats a UTC day. */
const quota = (env: Env) => env.QUOTA.get(env.QUOTA.idFromName("global"));

async function createChat(request: Request, env: Env): Promise<Response> {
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

/**
 * TEST_HOOKS only: /__test/room moves a room's clock, runs its alarm, or reports its state and
 * metrics; /__test/quota moves Quota's clock or reports its days.
 */
async function testHook(request: Request, env: Env, path: string): Promise<Response> {
  const b = await readBody(request);
  if (!b || typeof b.op !== "string") return json({ error: "bad request" }, 400);
  if (path === "/__test/quota") return json(await quota(env).test(b.op, b.offsetMs as number | undefined));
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
    if (path === "/__brnr/status" && request.method === "GET")
      return json({ up: true, checkedAt: new Date().toISOString() });

    const sock = ROOM_SOCKET.exec(path);
    const rest = request.method === "POST" && REST_PATHS.has(path);
    if (request.method === "POST" && (path === "/__test/room" || path === "/__test/quota") && env.TEST_HOOKS === "1")
      return testHook(request, env, path);
    if (!sock && !rest) return notFound();
    // Every request that reaches a Durable Object counts toward its IP's 10 a minute (Auth decision).
    const key = ipKey(request);
    if (key === null) return missingIp();
    const limitsOff = env.TEST_HOOKS === "1" && env.TEST_LIMITS === "off";
    if (!limitsOff && !(await env.RL_ROOM.limit({ key })).success) return json({ code: "RATE_LIMITED" }, 429);
    if (sock) return socket(request, env, sock[1] ?? "");
    if (path === "/v1/chats") return createChat(request, env);
    if (path === "/v1/chats/block") return block(request, env);
    return availability(request, env);
  },
} satisfies ExportedHandler<Env>;

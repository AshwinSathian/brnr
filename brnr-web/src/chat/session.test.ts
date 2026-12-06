/* eslint-disable @typescript-eslint/no-explicit-any -- the fake socket takes any event payload */
// ChatSession against a fake socket and a mocked E2EE adapter: one behaviour per test.
import { ChatEvents, CONTROL_CONNECT, type ClientToServerEvents, type HelloOk, type MessageEnvelope } from "@brnr/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ── Browser globals the session touches (vitest runs in node) ────────────────

class Storage {
  m = new Map<string, string>();
  getItem = (k: string) => this.m.get(k) ?? null;
  setItem = (k: string, v: string) => void this.m.set(k, v);
  removeItem = (k: string) => void this.m.delete(k);
}
const win = new EventTarget();
const doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
const hist = { state: null as unknown, replaceState: vi.fn((s: unknown) => (hist.state = s)) };
vi.stubGlobal("window", win);
vi.stubGlobal("document", doc);
vi.stubGlobal("history", hist);
vi.stubGlobal("sessionStorage", new Storage());

// ── Fake socket ──────────────────────────────────────────────────────────────

const DROP = Symbol("drop");
type Responder = (ev: string, p: any) => unknown;
type Payload<Ev extends keyof ClientToServerEvents> = Parameters<ClientToServerEvents[Ev]>[0];

class FakeSocket {
  static n = 0;
  id: string | undefined;
  connected = false;
  active = false;
  emitted: Array<[string, any]> = [];
  private handlers = new Map<string, Set<(p?: any) => void>>();
  /** Requests waiting for their ack: a close rejects them, as socket.ts does. */
  private waiting = new Set<(e: Error) => void>();
  constructor(public respond: Responder) {}
  on(ev: string, fn: (p?: any) => void) {
    (this.handlers.get(ev) ?? this.handlers.set(ev, new Set()).get(ev)!).add(fn);
    return this;
  }
  once(ev: string, fn: (p?: any) => void) {
    const w = (p?: any) => {
      this.off(ev, w);
      fn(p);
    };
    return this.on(ev, w);
  }
  off(ev: string, fn: (p?: any) => void) {
    this.handlers.get(ev)?.delete(fn);
    return this;
  }
  fire(ev: string, p?: any) {
    for (const fn of [...(this.handlers.get(ev) ?? [])]) fn(p);
  }
  emit(ev: string, p: any) {
    this.emitted.push([ev, p]);
  }
  request(ev: string, p: any) {
    this.emitted.push([ev, p]);
    if (!this.connected) return Promise.reject(new Error("not connected"));
    return new Promise((resolve, reject) => {
      this.waiting.add(reject);
      void Promise.resolve(this.respond(ev, p)).then((r) => {
        if (!this.waiting.delete(reject)) return;
        if (r === DROP) reject(new Error("timeout"));
        else resolve(r);
      });
    });
  }
  connect() {
    if (this.connected) return this;
    this.connected = this.active = true;
    this.id = `sock${++FakeSocket.n}`;
    this.fire("connect");
    return this;
  }
  /**
   * Ours (1000), or the room's close with `code`. As in socket.ts, only ours, 4404 and 4410 leave
   * it inactive; after any other close it is still trying to reconnect.
   */
  disconnect(code = 1000) {
    if (!this.connected && !this.active) return this;
    const was = this.connected;
    this.connected = false;
    this.active = ![1000, 4404, 4410].includes(code);
    this.id = undefined;
    for (const reject of this.waiting) reject(new Error("closed"));
    this.waiting.clear();
    if (was) this.fire("disconnect", code);
    return this;
  }
  /** As socket.ts: now, unless connected; a no-op while a handshake is under way. */
  retryNow() {
    if (this.connected) return this;
    this.active = false;
    return this.connect();
  }
  sent<Ev extends keyof ClientToServerEvents>(ev: Ev): Payload<Ev>[] {
    return this.emitted.filter((e) => e[0] === ev).map((e) => e[1] as Payload<Ev>);
  }
}

// ── Mocks ────────────────────────────────────────────────────────────────────

const CHAT = "abcdefghjkmn";
const ME = "me-device-000000";
const THEM = "them-device-00000";
const ENDS = Date.now() + 86_400_000;
let sock: FakeSocket;
let respond: Responder;

vi.mock("./socket", () => ({
  // The session connects it itself, once its listeners are on.
  RoomSocket: function RoomSocket() {
    sock = new FakeSocket((ev, p) => respond(ev, p));
    return sock;
  },
}));
const api = vi.hoisted(() => ({
  submitReport: vi.fn(() => Promise.resolve({ ok: true, reportId: "r" })),
  updateAndReload: vi.fn(),
}));
vi.mock("../api/chats", () => ({ submitReport: api.submitReport }));
vi.mock("../lib/swUpdate", () => ({ updateAndReload: api.updateAndReload }));

const e2 = vi.hoisted(() => ({
  getSeat: vi.fn(),
  getDeviceId: vi.fn(),
  loadLocal: vi.fn(),
  saveLocal: vi.fn(),
  helloDevice: vi.fn(),
  markSeatClaimed: vi.fn(),
  keyStatus: vi.fn(),
  peerSafetyGroups: vi.fn(),
  creatorInvite: vi.fn(),
  encryptOutgoing: vi.fn(),
  decryptIncoming: vi.fn(),
  forgetChat: vi.fn(),
  buildDisclosures: vi.fn(),
  markVerified: vi.fn(),
  isVerified: vi.fn(),
  endSeat: vi.fn(),
  seatLockName: (c: string) => `brnr-seat:${c}`,
}));
vi.mock("../crypto/e2ee", () => e2);

const { ChatSession, nicknameControl } = await import("./session");

// ── Helpers ──────────────────────────────────────────────────────────────────

const peer = (state: "active" | "left" = "active", online = true) => ({ participantId: THEM, state, online });

function helloOk(over: Partial<HelloOk> & { messages?: MessageEnvelope[] } = {}): HelloOk {
  const messages = over.messages ?? [];
  return {
    ok: true,
    self: { participantId: ME, state: "active", online: true },
    roster: [{ participantId: ME, state: "active", online: true }, peer()],
    sync: { ids: messages.map((m) => m.messageId), messages, serverNow: Date.now() },
    chatTtl: "1h",
    chatEndsAt: ENDS,
    ...over,
  };
}

const env = (id: string, extra: Partial<MessageEnvelope> = {}): MessageEnvelope => ({
  messageId: id,
  chatId: CHAT,
  senderDeviceId: THEM,
  createdAt: new Date().toISOString(),
  expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  bodyType: "e2ee",
  body: `body:${id}`,
  ...extra,
});

let seq = 0;
/** The default server: every hello ok, every send stored. */
function server(overrides: { [Ev in keyof ClientToServerEvents]?: (p: Payload<Ev>) => unknown } = {}): Responder {
  return (ev, p) => {
    const o: ((p: any) => unknown) | undefined = overrides[ev as keyof ClientToServerEvents];
    if (o) return o(p);
    if (ev === ChatEvents.ClientHello) return helloOk();
    if (ev === ChatEvents.SendMessage)
      return { ok: true, messageId: `srv-${++seq}`, createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 3_600_000).toISOString(), serverNow: Date.now() };
    return { ok: true };
  };
}

const settle = () => new Promise((r) => setTimeout(r, 150));
const tick = async (n = 6) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
};

let s: InstanceType<typeof ChatSession>;
let dispose: () => void;
async function open(opts: { steal?: boolean } = {}) {
  s = new ChatSession(CHAT);
  dispose = s.start(opts);
  await tick();
  return s;
}
const st = () => s.getSnapshot();
/** The first message on screen; the tests that use it have just put one there. */
const firstMessage = () => {
  const m = st().messages[0];
  if (!m) throw new Error("no message on screen");
  return m;
};

beforeEach(() => {
  vi.clearAllMocks();
  respond = server();
  (sessionStorage as unknown as Storage).m.clear();
  hist.state = null;
  e2.getSeat.mockResolvedValue({ chatId: CHAT, secret: "sec", chatEndsAt: ENDS, createdAt: Date.now(), claimed: true });
  e2.getDeviceId.mockResolvedValue(ME);
  e2.loadLocal.mockResolvedValue({ hidden: [], burns: [] });
  e2.saveLocal.mockResolvedValue(undefined);
  e2.helloDevice.mockResolvedValue({ deviceId: ME, boxPk: "box" });
  e2.markSeatClaimed.mockResolvedValue(undefined);
  // The chat's session exists (founded and answered) unless a test says otherwise.
  e2.keyStatus.mockResolvedValue("ready");
  e2.peerSafetyGroups.mockResolvedValue(["11111"]);
  e2.creatorInvite.mockResolvedValue(null);
  e2.encryptOutgoing.mockImplementation((_c: string, text: string) => Promise.resolve(`enc:${text}`));
  e2.decryptIncoming.mockImplementation((_c: string, _f: string, body: string) =>
    Promise.resolve({
      kind: "text",
      text: body.replace("body:", "text:"),
      message: {},
      messageKey: new Uint8Array(1),
      accepted: false,
    }),
  );
  e2.forgetChat.mockResolvedValue(undefined);
  e2.endSeat.mockResolvedValue(undefined);
  e2.buildDisclosures.mockImplementation((items: unknown[]) => items);
  e2.isVerified.mockResolvedValue(false);
});
afterEach(() => {
  dispose?.();
  vi.useRealTimers();
});

// ── Tests ────────────────────────────────────────────────────────────────────

describe("connect", () => {
  it("helloes with protocol 3 and the device, becomes connected, and shows the safety number from the session", async () => {
    await open();
    expect(st()).toMatchObject({ status: "connected", selfId: ME, chatTtl: "1h", chatEndsAt: ENDS, peerSafetyGroups: ["11111"] });
    expect(sock.sent(ChatEvents.ClientHello)[0]).toMatchObject({ e2eeProtocol: 3, e2eeDevice: { deviceId: ME, boxPk: "box" } });
    // The joiner publishes nothing; a founded chat sends no connect.
    expect(sock.sent(ChatEvents.PrekeyBundlePublish)).toEqual([]);
    expect(sock.sent(ChatEvents.SendMessage)).toEqual([]);
    expect(e2.markSeatClaimed).toHaveBeenCalledWith(CHAT, ENDS, expect.any(Number));
  });

  it("L7: serverNow follows the server's clock from the hello's skew", async () => {
    respond = server({ [ChatEvents.ClientHello]: () => ({ ...helloOk(), sync: { ...helloOk().sync, serverNow: Date.now() + 2 * 3_600_000 } }) });
    await open();
    expect(Math.round((s.serverNow() - Date.now()) / 60_000)).toBe(120);
  });

  it("CQ-20: reads the hello device on every connect", async () => {
    await open();
    sock.disconnect().connect();
    await tick();
    expect(e2.helloDevice).toHaveBeenCalledTimes(2);
    expect(sock.sent(ChatEvents.ClientHello)).toHaveLength(2);
  });

  it("claims an unclaimed seat, then rejoins", async () => {
    e2.getSeat.mockResolvedValueOnce({ chatId: CHAT, secret: "sec", chatEndsAt: ENDS, createdAt: Date.now(), claimed: false });
    e2.getSeat.mockResolvedValue({ chatId: CHAT, secret: "sec", chatEndsAt: ENDS, createdAt: Date.now(), claimed: true });
    await open();
    sock.disconnect().connect();
    await tick();
    expect(sock.sent(ChatEvents.ClientHello).map((h) => h.intent)).toEqual(["claim", "rejoin"]);
  });

  it("a claim that finds the creator there adds the joiner's row once; a rejoin adds none", async () => {
    e2.getSeat.mockResolvedValueOnce({ chatId: CHAT, secret: "sec", chatEndsAt: ENDS, createdAt: Date.now(), claimed: false });
    e2.getSeat.mockResolvedValue({ chatId: CHAT, secret: "sec", chatEndsAt: ENDS, createdAt: Date.now(), claimed: true });
    await open();
    expect(st().joined).toMatchObject({ by: "you" });
    const first = st().joined;
    sock.disconnect().connect();
    await tick();
    expect(st().joined).toBe(first);
  });

  it("a contact who joined while our socket was down still gets the creator's row and notice", async () => {
    let n = 0;
    respond = server({ [ChatEvents.ClientHello]: () => (++n === 1 ? helloOk({ roster: [{ participantId: ME, state: "active", online: true }] }) : helloOk()) });
    await open();
    const notices: string[] = [];
    s.onNotice((x) => notices.push(x.kind));
    expect(st().joined).toBeNull();
    sock.disconnect().connect();
    await tick();
    expect(st().joined).toMatchObject({ by: "contact" });
    expect(notices).toEqual(["peer_joined"]);
    // The roster's presence wins over the join's "online".
    expect(st().peer).toMatchObject({ online: true });
    sock.fire(ChatEvents.ParticipantJoined, { chatId: CHAT, participant: peer() });
    await tick();
    expect(notices).toEqual(["peer_joined"]);
    sock.disconnect().connect();
    await tick();
    expect(notices).toEqual(["peer_joined"]);
  });

  for (const [name, state, online, row] of [
    ["joined and went offline while we were away: a row, and they stay offline", "active", false, true],
    ["joined and left while we were away: no row, no notice", "left", false, false],
  ] as const) {
    it(`a contact who ${name}`, async () => {
      let n = 0;
      respond = server({
        [ChatEvents.ClientHello]: () =>
          ++n === 1
            ? helloOk({ roster: [{ participantId: ME, state: "active", online: true }] })
            : helloOk({ roster: [{ participantId: ME, state: "active", online: true }, peer(state, online)] }),
      });
      await open();
      const notices: string[] = [];
      s.onNotice((x) => notices.push(x.kind));
      sock.disconnect().connect();
      await tick();
      expect(st().peer).toMatchObject({ online: false, state });
      expect(!!st().joined).toBe(row);
      expect(notices).toEqual(row ? ["peer_joined"] : []);
    });
  }

  it("L4: a stored verified mark reaches the state on connect", async () => {
    e2.isVerified.mockResolvedValue(true);
    await open();
    expect(st()).toMatchObject({ peerSafetyGroups: ["11111"], verified: true });
  });

  it("L4: Mark verified sets it", async () => {
    await open();
    expect(st()).toMatchObject({ peerSafetyGroups: ["11111"], verified: false });
    e2.markVerified.mockResolvedValue(true);
    expect(await s.markVerified()).toBe(true);
    expect(st().verified).toBe(true);
    // A failed mark (or a stale read) never takes verified back down.
    e2.markVerified.mockResolvedValue(false);
    e2.isVerified.mockResolvedValue(false);
    expect(await s.markVerified()).toBe(false);
    expect(st().verified).toBe(true);
  });

  it("D11: Clear this screen drops every message and queued send here, keeps the seat, and a resync doesn't bring them back", async () => {
    respond = server({ [ChatEvents.ClientHello]: () => helloOk({ messages: [env("m1")] }) });
    await open();
    s.sendMessage("queued?");
    await tick();
    expect(st().messages.length).toBeGreaterThan(0);
    s.clearScreen();
    expect(st().messages).toEqual([]);
    expect(e2.forgetChat).not.toHaveBeenCalled();
    sock.disconnect().connect();
    await tick();
    expect(st().messages).toEqual([]);
  });

  it("a rejoin with the contact already there adds no row", async () => {
    await open();
    expect(st().peer).not.toBeNull();
    expect(st().joined).toBeNull();
  });

  // Was "retries an expired token and an unregistered device once each": the burner, its tokens and
  // the device registry are gone (cf-backend plan, Auth), so the seat secret is the hello's only proof.
  it("the hello carries no token and no device registration, and connects", async () => {
    await open();
    expect(sock.sent(ChatEvents.ClientHello)).toHaveLength(1);
    expect(sock.sent(ChatEvents.ClientHello)[0]).not.toHaveProperty("accessToken");
    expect(sock.sent(ChatEvents.ClientHello)[0]).toMatchObject({ seatSecret: "sec", intent: "rejoin" });
    expect(st().status).toBe("connected");
  });

  it("CLIENT_OUTDATED shows the reload screen and reloads", async () => {
    respond = server({ [ChatEvents.ClientHello]: () => ({ ok: false, code: "CLIENT_OUTDATED" }) });
    await open();
    expect(st().outdated).toBe(true);
    expect(api.updateAndReload).toHaveBeenCalled();
  });

  it("a final refusal on a claim forgets the chat; on a rejoin it keeps it", async () => {
    respond = server({ [ChatEvents.ClientHello]: () => ({ ok: false, code: "CHAT_FULL" }) });
    e2.getSeat.mockResolvedValue({ chatId: CHAT, secret: "sec", chatEndsAt: ENDS, createdAt: Date.now(), claimed: false });
    await open();
    expect(st().refusal).toEqual({ kind: "full" });
    expect(e2.forgetChat).toHaveBeenCalledWith(CHAT);
    dispose();
    vi.clearAllMocks();
    e2.getSeat.mockResolvedValue({ chatId: CHAT, secret: "sec", chatEndsAt: ENDS, createdAt: Date.now(), claimed: true });
    respond = server({ [ChatEvents.ClientHello]: () => ({ ok: false, code: "CHAT_ENDED", reason: "wiped", by: THEM }) });
    await open();
    expect(st().refusal).toEqual({ kind: "ended", reason: "wiped", by: "contact" });
    expect(e2.forgetChat).not.toHaveBeenCalled();
    // ZCOR-1: the seat is marked ended, so the Return list drops it; keys stay until the sweep.
    expect(e2.endSeat).toHaveBeenCalledWith(CHAT, { kind: "ended", reason: "wiped", by: "contact" });
  });

  it("a rejoin that finds no chat (server restart) is gone, not a typo; keys kept, seat ended", async () => {
    respond = server({ [ChatEvents.ClientHello]: () => ({ ok: false, code: "CHAT_NOT_FOUND" }) });
    await open();
    expect(st().refusal).toEqual({ kind: "gone" });
    expect(e2.forgetChat).not.toHaveBeenCalled();
    expect(e2.endSeat).toHaveBeenCalledWith(CHAT, { kind: "gone" });
    dispose();
    vi.clearAllMocks();
    e2.getSeat.mockResolvedValue({ chatId: CHAT, secret: "sec", chatEndsAt: ENDS, createdAt: Date.now(), claimed: false });
    await open();
    expect(st().refusal).toEqual({ kind: "not_found" });
    expect(e2.forgetChat).toHaveBeenCalledWith(CHAT);
  });

  it("ZCOR-1: an ended seat shows its refusal again without connecting", async () => {
    const ended = { kind: "ended", reason: "absent", by: null } as const;
    e2.getSeat.mockResolvedValue({ chatId: CHAT, secret: "", chatEndsAt: ENDS, createdAt: Date.now(), claimed: true, ended });
    await open();
    expect(st().refusal).toEqual(ended);
    expect(e2.getDeviceId).not.toHaveBeenCalled();
  });

  it("ZCOR-7: keys gone after boot (swept elsewhere) end as not_seated instead of reconnecting forever", async () => {
    e2.helloDevice.mockRejectedValue(new Error("NO_CHAT_IDENTITY"));
    await open();
    expect(st().refusal).toEqual({ kind: "not_seated" });
    expect(e2.forgetChat).toHaveBeenCalledWith(CHAT);
    expect(sock.sent(ChatEvents.ClientHello)).toEqual([]);
  });

  it("a retryable refusal is an error with a notice, and reconnects later", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    let n = 0;
    respond = server({ [ChatEvents.ClientHello]: () => (++n === 1 ? { ok: false, code: "RATE_LIMITED" } : helloOk()) });
    s = new ChatSession(CHAT);
    const notices: string[] = [];
    s.onNotice((x) => notices.push(x.kind));
    dispose = s.start();
    await vi.advanceTimersByTimeAsync(10);
    expect(st().status).toBe("error");
    expect(notices).toEqual(["rate_limited"]);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(st().status).toBe("connected");
  });

  it("refuses without a seat, and when another tab holds the lock", async () => {
    e2.getSeat.mockResolvedValueOnce(null);
    await open();
    expect(st().refusal).toEqual({ kind: "not_seated" });
    dispose();
    const first = await open();
    const second = new ChatSession(CHAT);
    const d2 = second.start();
    await settle();
    expect(second.getSnapshot().refusal).toEqual({ kind: "other_tab" });
    d2();
    // "Use it here": the first tab is told it moved.
    const d3 = second.start({ steal: true });
    await tick();
    expect(first.getSnapshot().refusal).toEqual({ kind: "moved" });
    expect(second.getSnapshot().status).toBe("connected");
    d3();
  });

  it("ZCOR-2: Use it here hands this tab's unsent messages to the new tab, which sends them", async () => {
    const first = await open();
    e2.encryptOutgoing.mockResolvedValue(null);
    first.sendMessage("queued one");
    first.sendMessage("queued two");
    await tick();
    expect(first.getSnapshot().messages.map((m) => m.queued)).toEqual([true, true]);
    const cmids = first.getSnapshot().messages.map((m) => m.clientMessageId);
    e2.encryptOutgoing.mockImplementation((_c: string, text: string) => Promise.resolve(`enc:${text}`));
    const second = new ChatSession(CHAT);
    const d2 = second.start({ steal: true });
    await settle();
    expect(first.getSnapshot().refusal).toEqual({ kind: "moved" });
    expect(first.getSnapshot().messages).toEqual([]);
    expect(second.getSnapshot().messages.map((m) => [m.clientMessageId, m.plaintext, m.pending, m.queued])).toEqual([
      [cmids[0], "queued one", false, false],
      [cmids[1], "queued two", false, false],
    ]);
    expect(sock.sent(ChatEvents.SendMessage).map((p) => p.clientMessageId)).toEqual(cmids);
    d2();
  });

  it("ZCOR-2: a handed-over send the new tab's sync shows as landed keeps its text, not a duplicate", async () => {
    let release!: (v: unknown) => void;
    let cmid = "";
    respond = server({
      [ChatEvents.SendMessage]: (p) => ((cmid = p.clientMessageId ?? ""), new Promise((r) => (release = r))),
    });
    const first = await open();
    first.sendMessage("in flight");
    await tick();
    respond = server({ [ChatEvents.ClientHello]: () => helloOk({ messages: [env("landed", { senderDeviceId: ME, clientMessageId: cmid })] }) });
    const second = new ChatSession(CHAT);
    const d2 = second.start({ steal: true });
    await settle();
    release({ ok: false, code: "INTERNAL" });
    await tick();
    expect(second.getSnapshot().messages).toEqual([expect.objectContaining({ messageId: "landed", plaintext: "in flight" })]);
    expect(second.getSnapshot().messages[0]?.unreadable).toBeUndefined();
    d2();
  });

  it("COR-11: a seat whose database is gone becomes not_seated, and the stray seat goes", async () => {
    e2.getDeviceId.mockRejectedValueOnce(new Error("NO_CHAT_IDENTITY"));
    await open();
    expect(st().refusal).toEqual({ kind: "not_seated" });
    expect(e2.forgetChat).toHaveBeenCalledWith(CHAT);
  });

  it("COR-3: a throw after the ack drops the socket instead of hanging, and Try again works", async () => {
    e2.markSeatClaimed.mockRejectedValueOnce(new DOMException("closed", "InvalidStateError"));
    await open();
    expect(st().status).toBe("error");
    expect(sock.connected).toBe(false);
    s.retryConnection();
    await tick();
    expect(st().status).toBe("connected");
  });

  it("a boot that failed before the socket existed is redone by Try again", async () => {
    e2.loadLocal.mockRejectedValueOnce(new Error("quota"));
    await open();
    expect(st().status).toBe("error");
    s.retryConnection();
    await tick();
    expect(st().status).toBe("connected");
  });

  // Was "a token failure…": with no token, the hello's other lookup before the ack is the device.
  it("a hello device read that fails is an error that revives on its own, and wake skips the backoff", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    e2.helloDevice.mockRejectedValueOnce(new Error("offline"));
    s = new ChatSession(CHAT);
    dispose = s.start();
    await vi.advanceTimersByTimeAsync(10);
    expect(st().status).toBe("error");
    await vi.advanceTimersByTimeAsync(5_000);
    expect(st().status).toBe("connected");
    sock.disconnect();
    win.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(10);
    expect(st().status).toBe("connected");
  });

  it("a hello with no ack reconnects later", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    let n = 0;
    respond = server({ [ChatEvents.ClientHello]: () => (++n === 1 ? DROP : helloOk()) });
    s = new ChatSession(CHAT);
    dispose = s.start();
    await vi.advanceTimersByTimeAsync(10);
    expect(st().status).not.toBe("connected");
    await vi.advanceTimersByTimeAsync(5_000);
    expect(st().status).toBe("connected");
  });
});

describe("keys: one session per chat (SPEC §8)", () => {
  const LINK = { bundle: { deviceId: ME }, invite: { commitment: "c".repeat(43), psk: "p".repeat(43) } };
  const creatorSeat = () => ({ chatId: CHAT, secret: "sec", chatEndsAt: ENDS, createdAt: Date.now(), claimed: true, creator: true });
  const alone = () => helloOk({ roster: [{ participantId: ME, state: "active", online: true }] });

  it("the creator publishes its bundle with an ack, and the link shows only after the server has it", async () => {
    e2.getSeat.mockResolvedValue(creatorSeat());
    e2.keyStatus.mockResolvedValue("waiting");
    e2.creatorInvite.mockResolvedValue(LINK);
    let publishOk = false;
    respond = server({ [ChatEvents.ClientHello]: alone, [ChatEvents.PrekeyBundlePublish]: () => (publishOk ? { ok: true } : { ok: false, code: "BAD_PAYLOAD" }) });
    await open();
    expect(sock.sent(ChatEvents.PrekeyBundlePublish)).toEqual([{ v: 3, chatId: CHAT, participantId: ME, bundle: LINK.bundle }]);
    expect(st().invite).toBeNull();
    // Waiting for the founding: no safety number, and the creator never founds or sends a connect.
    expect(st().peerSafetyGroups).toBeNull();
    expect(sock.sent(ChatEvents.SendMessage)).toEqual([]);
    publishOk = true;
    sock.disconnect().connect();
    await tick();
    expect(st().invite).toEqual(LINK.invite);
  });

  it("the creator accepts the founding, answers with its connect, then flushes what it queued", async () => {
    e2.getSeat.mockResolvedValue(creatorSeat());
    e2.keyStatus.mockResolvedValue("waiting");
    e2.creatorInvite.mockResolvedValue(LINK);
    await open();
    s.sendMessage("written while waiting");
    await tick();
    expect(st().messages[0]).toMatchObject({ queued: true });
    expect(sock.sent(ChatEvents.SendMessage)).toEqual([]);
    // The joiner's hidden connect founds the session here.
    e2.decryptIncoming.mockResolvedValueOnce({ kind: "control", accepted: true });
    e2.keyStatus.mockResolvedValue("ready");
    sock.fire(ChatEvents.MessageCreated, env("connect-in"));
    await tick(12);
    expect(e2.encryptOutgoing.mock.calls.map((c: unknown[]) => c[1])).toEqual([CONTROL_CONNECT, "written while waiting"]);
    const sent = sock.sent(ChatEvents.SendMessage);
    expect(sent.map((p) => p.body)).toEqual([`enc:${CONTROL_CONNECT}`, "enc:written while waiting"]);
    // Neither control shows: the incoming one is removed, ours is hidden by its cmid.
    expect(st().messages.map((m) => m.plaintext)).toEqual(["written while waiting"]);
    expect(st().messages[0]).toMatchObject({ queued: false, pending: false });
    expect(st().peerSafetyGroups).toEqual(["11111"]);
  });

  it("the joiner founds with a hidden connect after the hello; a dropped ack resends it on the next hello", async () => {
    e2.keyStatus.mockResolvedValue("waiting");
    let drop = true;
    respond = server({
      [ChatEvents.SendMessage]: (p) =>
        drop
          ? DROP
          : { ok: true, messageId: `srv-${p.clientMessageId}`, createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 3_600_000).toISOString(), serverNow: Date.now() },
    });
    await open();
    const first = sock.sent(ChatEvents.SendMessage);
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ body: `enc:${CONTROL_CONNECT}` });
    expect(sock.sent(ChatEvents.PrekeyBundlePublish)).toEqual([]);
    // The lost ack drops the socket; the next hello sends the same control again, freshly encrypted.
    drop = false;
    e2.keyStatus.mockResolvedValue("connecting");
    sock.disconnect().connect();
    await tick(12);
    const all = sock.sent(ChatEvents.SendMessage);
    expect(all).toHaveLength(2);
    expect(all[1]!.clientMessageId).toBe(all[0]!.clientMessageId);
    expect(e2.encryptOutgoing.mock.calls.filter((c) => c[1] === CONTROL_CONNECT)).toHaveLength(2);
    expect(st().messages).toEqual([]);
    expect(st().peerSafetyGroups).toEqual(["11111"]);
    // Stored once: a later hello in this run doesn't send another.
    sock.disconnect().connect();
    await tick(12);
    expect(sock.sent(ChatEvents.SendMessage)).toHaveLength(2);
  });

  it("a wrong commitment (the encrypt refuses) sends nothing and keeps the connect for later", async () => {
    e2.keyStatus.mockResolvedValue("waiting");
    e2.encryptOutgoing.mockResolvedValue(null);
    await open();
    expect(e2.encryptOutgoing).toHaveBeenCalledWith(CHAT, CONTROL_CONNECT);
    expect(sock.sent(ChatEvents.SendMessage)).toEqual([]);
    expect(st().refusal).toBeNull();
  });

  it("a session that can never be founded or continued here ends the chat as session lost, and nothing is sent", async () => {
    e2.keyStatus.mockResolvedValue("lost");
    await open();
    expect(st().refusal).toEqual({ kind: "session_lost" });
    expect(sock.sent(ChatEvents.SendMessage)).toEqual([]);
    expect(e2.forgetChat).not.toHaveBeenCalled();
    // It can't come back, so it leaves the Return list.
    expect(e2.endSeat).toHaveBeenCalledWith(CHAT, { kind: "session_lost" });
    expect((await navigator.locks.query()).held?.filter((l) => l.name === `brnr-seat:${CHAT}`)).toEqual([]);
  });

  it("a stored state that stops parsing mid-chat ends it as session lost", async () => {
    await open();
    e2.decryptIncoming.mockResolvedValueOnce({ kind: "lost" });
    sock.fire(ChatEvents.MessageCreated, env("m1"));
    await tick();
    expect(st().refusal).toEqual({ kind: "session_lost" });
    expect(e2.endSeat).toHaveBeenCalledWith(CHAT, { kind: "session_lost" });
  });

  it("a creator that accepted answers with its connect once per run, so a reload can't leave the joiner pending", async () => {
    e2.getSeat.mockResolvedValue(creatorSeat());
    e2.keyStatus.mockResolvedValue("ready");
    e2.creatorInvite.mockResolvedValue(LINK);
    await open();
    await tick(12);
    expect(sock.sent(ChatEvents.SendMessage).map((p) => p.body)).toEqual([`enc:${CONTROL_CONNECT}`]);
    // Acked: a later hello in this run sends no other.
    sock.disconnect().connect();
    await tick(12);
    expect(sock.sent(ChatEvents.SendMessage)).toHaveLength(1);
  });

  it("a joiner arriving gives the creator a notice and a joined row", async () => {
    respond = server({ [ChatEvents.ClientHello]: alone });
    await open();
    const notices: string[] = [];
    s.onNotice((x) => notices.push(x.kind));
    sock.fire(ChatEvents.ParticipantJoined, { chatId: CHAT, participant: peer() });
    await tick();
    expect(notices).toEqual(["peer_joined"]);
    expect(st().peer).toMatchObject({ participantId: THEM, online: true });
    // L3: the joined moment is a row in the log, not a toast.
    expect(st().joined).toMatchObject({ by: "contact", sent: 0 });
  });
});

describe("couldn't connect: 60 s with them here and no session", () => {
  const creatorSeat = () => ({ chatId: CHAT, secret: "sec", chatEndsAt: ENDS, createdAt: Date.now(), claimed: true, creator: true });
  const FAKE = { toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] } as const;
  async function openFake() {
    vi.useFakeTimers({ toFake: [...FAKE.toFake] });
    s = new ChatSession(CHAT);
    dispose = s.start();
    await vi.advanceTimersByTimeAsync(10);
  }

  it("the creator with a contact present and no founding shows it after 60 s; the founding clears it", async () => {
    e2.getSeat.mockResolvedValue(creatorSeat());
    e2.keyStatus.mockResolvedValue("waiting");
    await openFake();
    expect(st()).toMatchObject({ keys: "waiting", stuck: false, refusal: null });
    await vi.advanceTimersByTimeAsync(59_000);
    expect(st().stuck).toBe(false);
    await vi.advanceTimersByTimeAsync(1_000);
    // A notice, not an end: still connected, nothing sent, the prekey untouched.
    expect(st()).toMatchObject({ stuck: true, refusal: null, status: "connected" });
    expect(e2.forgetChat).not.toHaveBeenCalled();
    // A late founding still works and clears it.
    e2.decryptIncoming.mockResolvedValueOnce({ kind: "control", accepted: true });
    e2.keyStatus.mockResolvedValue("ready");
    sock.fire(ChatEvents.MessageCreated, env("connect-in"));
    await vi.advanceTimersByTimeAsync(10);
    expect(st()).toMatchObject({ keys: "ready", stuck: false });
  });

  it("the joiner whose founding goes unanswered shows it too, and an answer makes it ready", async () => {
    // Waiting until its connect is encrypted (that founds), then pending until they answer.
    e2.keyStatus.mockImplementation(() => Promise.resolve(e2.encryptOutgoing.mock.calls.length ? "connecting" : "waiting"));
    await openFake();
    expect(st().keys).toBe("connecting");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(st().stuck).toBe(true);
    e2.decryptIncoming.mockResolvedValueOnce({ kind: "control", accepted: false });
    e2.keyStatus.mockResolvedValue("ready");
    sock.fire(ChatEvents.MessageCreated, env("their-connect"));
    await vi.advanceTimersByTimeAsync(10);
    expect(st()).toMatchObject({ keys: "ready", stuck: false });
  });

  it("counts only while the contact is present: away stops it, and back starts it over from zero", async () => {
    e2.keyStatus.mockResolvedValue("connecting");
    respond = server({ [ChatEvents.ClientHello]: () => helloOk({ roster: [{ participantId: ME, state: "active", online: true }, peer("active", false)] }) });
    await openFake();
    // The creator is away for minutes: no notice, however long.
    await vi.advanceTimersByTimeAsync(120_000);
    expect(st().stuck).toBe(false);
    sock.fire(ChatEvents.Presence, { chatId: CHAT, participantId: THEM, online: true });
    await vi.advanceTimersByTimeAsync(40_000);
    sock.fire(ChatEvents.Presence, { chatId: CHAT, participantId: THEM, online: false });
    await vi.advanceTimersByTimeAsync(40_000);
    sock.fire(ChatEvents.Presence, { chatId: CHAT, participantId: THEM, online: true });
    await vi.advanceTimersByTimeAsync(59_000);
    expect(st().stuck).toBe(false);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(st().stuck).toBe(true);
  });

  it("a keys check that fails is tried again on the retry tick, so the keys can't stay short of ready", async () => {
    e2.getSeat.mockResolvedValue(creatorSeat());
    e2.keyStatus.mockRejectedValueOnce(new Error("idb"));
    e2.keyStatus.mockResolvedValue("ready");
    await openFake();
    expect(st().keys).toBeNull();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(st()).toMatchObject({ keys: "ready", peerSafetyGroups: ["11111"] });
  });

  it("a keys check asked for while one is in flight reads again after it, so the accept isn't missed", async () => {
    e2.getSeat.mockResolvedValue(creatorSeat());
    let release: (k: string) => void = () => undefined;
    // The hello's check hangs; meanwhile the founding is accepted.
    e2.keyStatus.mockImplementationOnce(() => new Promise((r) => (release = r)));
    e2.keyStatus.mockResolvedValue("ready");
    await openFake();
    e2.decryptIncoming.mockResolvedValueOnce({ kind: "control", accepted: true });
    sock.fire(ChatEvents.MessageCreated, env("connect-in"));
    await vi.advanceTimersByTimeAsync(10);
    release("waiting");
    await vi.advanceTimersByTimeAsync(10);
    expect(st().keys).toBe("ready");
  });

  it("a keys check from a run that ended changes nothing", async () => {
    let release: (k: string) => void = () => undefined;
    e2.keyStatus.mockImplementationOnce(() => new Promise((r) => (release = r)));
    await openFake();
    dispose();
    release("lost");
    await vi.advanceTimersByTimeAsync(10);
    expect(st().refusal).toBeNull();
    expect(e2.endSeat).not.toHaveBeenCalled();
  });

  it("our own connection dropping stops the clock, and a ready session never starts it", async () => {
    e2.keyStatus.mockResolvedValue("waiting");
    e2.getSeat.mockResolvedValue(creatorSeat());
    await openFake();
    await vi.advanceTimersByTimeAsync(50_000);
    sock.disconnect();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(st().stuck).toBe(false);
    dispose();
    e2.keyStatus.mockResolvedValue("ready");
    await openFake();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(st()).toMatchObject({ keys: "ready", stuck: false });
  });
});

describe("sending", () => {
  it("COR-2: a message sends at once from the session's own store and settles as delivered", async () => {
    await open();
    s.sendMessage("hello", { burnAfterReading: true });
    await tick();
    const [p] = sock.sent(ChatEvents.SendMessage);
    expect(p).toMatchObject({ chatId: CHAT, body: 'enc:{"_brnrViewOnce":"hello"}', burnAfterReading: true, clientMessageId: expect.any(String) as unknown });
    expect(st().messages[0]).toMatchObject({ messageId: expect.stringMatching(/^srv-/) as unknown, plaintext: "hello", pending: false });
  });

  it("COR-3: an encrypt that throws is Not sent, and Retry sends it with the same clientMessageId", async () => {
    e2.encryptOutgoing.mockRejectedValueOnce(new DOMException("closed", "InvalidStateError"));
    await open();
    s.sendMessage("x");
    await tick();
    const m = firstMessage();
    expect(m).toMatchObject({ sendFailed: true, pending: false });
    s.retryMessage(m.clientMessageId!);
    await tick();
    expect(st().messages[0]).toMatchObject({ sendFailed: false, pending: false, messageId: expect.stringMatching(/^srv-/) as unknown });
    expect(sock.sent(ChatEvents.SendMessage)[0]?.clientMessageId).toBe(m.clientMessageId);
  });

  it("an encrypt that can't go yet puts the message back in the queue", async () => {
    await open();
    e2.encryptOutgoing.mockResolvedValue(null);
    s.sendMessage("x");
    await tick();
    expect(st().messages[0]).toMatchObject({ queued: true, pending: false });
    expect(sock.sent(ChatEvents.SendMessage)).toEqual([]);
  });

  it("a refused send is Not sent; RATE_LIMITED tells the page; CHAT_ENDED rehelloes", async () => {
    respond = server({ [ChatEvents.SendMessage]: (p) => ({ ok: false, code: p.body === "enc:a" ? "RATE_LIMITED" : "CHAT_ENDED" }) });
    await open();
    const notices: string[] = [];
    s.onNotice((x) => notices.push(x.kind));
    s.sendMessage("a");
    await tick();
    expect(st().messages[0]?.sendFailed).toBe(true);
    expect(notices).toEqual(["rate_limited"]);
    s.sendMessage("b");
    await tick();
    expect(sock.sent(ChatEvents.ClientHello)).toHaveLength(2);
  });

  it("COR-7: a lost ack keeps it sending, rehelloes, and a sync without it sends it again with the same id", async () => {
    let n = 0;
    respond = server({ [ChatEvents.SendMessage]: () => (++n === 1 ? DROP : { ok: true, messageId: "srv-x", createdAt: "", expiresAt: new Date(Date.now() + 1e6).toISOString(), serverNow: Date.now() }) });
    await open();
    s.sendMessage("x");
    await tick(10);
    const sends = sock.sent(ChatEvents.SendMessage);
    expect(sends).toHaveLength(2);
    expect(sends[1]?.clientMessageId).toBe(sends[0]?.clientMessageId);
    expect(sock.sent(ChatEvents.ClientHello)).toHaveLength(2);
    expect(st().messages).toHaveLength(1);
    expect(st().messages[0]).toMatchObject({ messageId: "srv-x", pending: false });
  });

  it("COR-7: a lost ack whose message the sync shows as landed becomes delivered, not a duplicate", async () => {
    let cmid = "";
    let first = true;
    respond = server({
      [ChatEvents.SendMessage]: (p) => {
        cmid = p.clientMessageId ?? "";
        return first ? ((first = false), DROP) : { ok: true };
      },
      [ChatEvents.ClientHello]: () =>
        helloOk({ messages: cmid ? [env("landed", { senderDeviceId: ME, clientMessageId: cmid })] : [] }),
    });
    await open();
    s.sendMessage("x");
    await tick(10);
    expect(st().messages).toEqual([expect.objectContaining({ messageId: "landed", plaintext: "x" })]);
    expect(sock.sent(ChatEvents.SendMessage)).toHaveLength(1);
  });

  it("COR-7: deleting a message in flight deletes it for both once the ack lands", async () => {
    let release!: (v: unknown) => void;
    respond = server({ [ChatEvents.SendMessage]: () => new Promise((r) => (release = r)) });
    await open();
    s.sendMessage("oops");
    await tick();
    s.deleteMessage(firstMessage().messageId);
    expect(st().messages).toEqual([]);
    release({ ok: true, messageId: "srv-oops", createdAt: "", expiresAt: "", serverNow: Date.now() });
    await tick();
    expect(sock.sent(ChatEvents.DeleteMessage)).toEqual([{ chatId: CHAT, messageId: "srv-oops" }]);
    expect(st().messages).toEqual([]);
  });

  it("ZCOR-4: a delete after the ack that the server can't take yet is kept and sent again after the next hello", async () => {
    let release!: (v: unknown) => void;
    let deletes = 0;
    respond = server({
      [ChatEvents.SendMessage]: () => new Promise((r) => (release = r)),
      [ChatEvents.DeleteMessage]: () => (++deletes === 1 ? { ok: false, code: "NOT_READY" } : { ok: true }),
      [ChatEvents.ClientHello]: () => helloOk({ messages: deletes ? [env("srv-oops", { senderDeviceId: ME })] : [] }),
    });
    await open();
    s.sendMessage("oops");
    await tick();
    s.deleteMessage(firstMessage().messageId);
    release({ ok: true, messageId: "srv-oops", createdAt: "", expiresAt: "", serverNow: Date.now() });
    await tick();
    expect(sock.sent(ChatEvents.DeleteMessage)).toEqual([{ chatId: CHAT, messageId: "srv-oops" }]);
    sock.disconnect().connect();
    await tick();
    expect(sock.sent(ChatEvents.DeleteMessage)).toHaveLength(2);
    // Hidden, and its text was never cached: a resync can't bring it back.
    expect(st().messages).toEqual([]);
    expect(e2.saveLocal).toHaveBeenLastCalledWith(CHAT, expect.objectContaining({ deletes: [] }));
  });

  it("ZCOR-8: a send refused NOT_READY (sent before the hello) stays sending and goes again after the hello", async () => {
    let n = 0;
    respond = server({
      [ChatEvents.SendMessage]: () =>
        ++n === 1 ? { ok: false, code: "NOT_READY" } : { ok: true, messageId: "srv-r", createdAt: "", expiresAt: new Date(Date.now() + 1e6).toISOString(), serverNow: Date.now() },
    });
    await open();
    s.sendMessage("x");
    await tick(10);
    const sends = sock.sent(ChatEvents.SendMessage);
    expect(sends).toHaveLength(2);
    expect(sends[1]?.clientMessageId).toBe(sends[0]?.clientMessageId);
    expect(st().messages[0]).toMatchObject({ messageId: "srv-r", pending: false });
    expect(st().messages[0]?.sendFailed).toBeFalsy();
  });

  it("COR-7: deleted in flight with a lost ack: a sync that shows it deletes it, and it never shows", async () => {
    let cmid = "";
    let first = true;
    respond = server({
      [ChatEvents.SendMessage]: (p) => {
        cmid = p.clientMessageId ?? "";
        return first ? ((first = false), new Promise(() => undefined)) : { ok: true };
      },
      [ChatEvents.ClientHello]: () => helloOk({ messages: cmid ? [env("landed", { senderDeviceId: ME, clientMessageId: cmid })] : [] }),
    });
    await open();
    s.sendMessage("oops");
    await tick();
    s.deleteMessage(firstMessage().messageId);
    sock.disconnect().connect();
    await tick();
    expect(sock.sent(ChatEvents.DeleteMessage)).toEqual([{ chatId: CHAT, messageId: "landed" }]);
    expect(st().messages).toEqual([]);
  });

  it("O6, UX-6: delete for both waits 5 s for Undo and emits nothing until then", async () => {
    await open();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    sock.fire(ChatEvents.MessageCreated, env("m1", { senderDeviceId: ME }));
    sock.fire(ChatEvents.MessageCreated, env("m2", { senderDeviceId: ME }));
    await vi.advanceTimersByTimeAsync(10);
    s.deleteMessage("m1");
    // Hidden from view at once, but nothing has left the browser.
    expect(st().held).toEqual(new Set(["m1"]));
    await vi.advanceTimersByTimeAsync(4_999);
    expect(sock.sent(ChatEvents.DeleteMessage)).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(sock.sent(ChatEvents.DeleteMessage)).toEqual([{ chatId: CHAT, messageId: "m1" }]);
    expect(st().held.size).toBe(0);
    expect(st().messages.map((m) => m.messageId)).toEqual(["m2"]);

    // Undo inside the window: never sent, back on screen.
    s.deleteMessage("m2");
    await vi.advanceTimersByTimeAsync(3_000);
    s.undoDelete("m2");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sock.sent(ChatEvents.DeleteMessage)).toHaveLength(1);
    expect(st().held.size).toBe(0);
    expect(st().messages.map((m) => m.messageId)).toEqual(["m2"]);
  });

  it("a delete whose window closes offline is final here, kept on disk, and sent after the next hello", async () => {
    await open();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const notices: string[] = [];
    s.onNotice((n) => notices.push(n.kind));
    sock.fire(ChatEvents.MessageCreated, env("m1", { senderDeviceId: ME }));
    await vi.advanceTimersByTimeAsync(10);
    sock.disconnect();
    s.deleteMessage("m1"); // offline from the start: still held for Undo
    expect(st().held).toEqual(new Set(["m1"]));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(st().messages).toEqual([]);
    expect(notices).toContain("delete_queued");
    expect(e2.saveLocal).toHaveBeenLastCalledWith(CHAT, expect.objectContaining({ deletes: ["m1"], hidden: expect.arrayContaining(["m1"]) as unknown }));
    expect(sock.sent(ChatEvents.DeleteMessage)).toEqual([]);
    sock.connect();
    await vi.advanceTimersByTimeAsync(200);
    expect(sock.sent(ChatEvents.DeleteMessage)).toEqual([{ chatId: CHAT, messageId: "m1" }]);
    expect(e2.saveLocal).toHaveBeenLastCalledWith(CHAT, expect.objectContaining({ deletes: [] }));
  });

  it("Leave sends a held delete before the seat goes, and a wipe just drops it", async () => {
    respond = server({ [ChatEvents.Leave]: () => ({ ok: true }) });
    await open();
    sock.fire(ChatEvents.MessageCreated, env("m1", { senderDeviceId: ME }));
    await tick();
    s.deleteMessage("m1");
    await s.leaveChat();
    const order = sock.emitted.map(([ev]) => ev).filter((ev) => ev === ChatEvents.DeleteMessage || ev === ChatEvents.Leave);
    expect(order).toEqual([ChatEvents.DeleteMessage, ChatEvents.Leave]);
  });

  it("a refused delete for both stays queued for a busy server, and settles on a final refusal", async () => {
    let code = "RATE_LIMITED";
    respond = server({ [ChatEvents.DeleteMessage]: () => ({ ok: false, code }) });
    await open();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    sock.fire(ChatEvents.MessageCreated, env("m1", { senderDeviceId: ME }));
    await vi.advanceTimersByTimeAsync(10);
    s.deleteMessage("m1");
    await vi.advanceTimersByTimeAsync(5_100);
    expect(e2.saveLocal).toHaveBeenLastCalledWith(CHAT, expect.objectContaining({ deletes: ["m1"] }));
    code = "FORBIDDEN";
    sock.disconnect().connect();
    await vi.advanceTimersByTimeAsync(300);
    expect(e2.saveLocal).toHaveBeenLastCalledWith(CHAT, expect.objectContaining({ deletes: [] }));
  });

  it("a stop that keeps the screen (moved to another tab) keeps a held delete for later", async () => {
    await open();
    sock.fire(ChatEvents.MessageCreated, env("m1", { senderDeviceId: ME }));
    await tick();
    s.deleteMessage("m1");
    sock.fire(ChatEvents.SeatMoved, {});
    expect(st().held.size).toBe(0);
    expect(st().messages).toEqual([]);
    expect(e2.saveLocal).toHaveBeenLastCalledWith(CHAT, expect.objectContaining({ deletes: ["m1"] }));
  });

  it("Undo after the window says so (false)", async () => {
    await open();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    sock.fire(ChatEvents.MessageCreated, env("m1", { senderDeviceId: ME }));
    await vi.advanceTimersByTimeAsync(10);
    s.deleteMessage("m1");
    await vi.advanceTimersByTimeAsync(5_000);
    expect(s.undoDelete("m1")).toBe(false);
  });

  it("leaving the page sends a held delete at once", async () => {
    await open();
    sock.fire(ChatEvents.MessageCreated, env("m1", { senderDeviceId: ME }));
    await tick();
    s.deleteMessage("m1");
    dispose();
    expect(sock.sent(ChatEvents.DeleteMessage)).toEqual([{ chatId: CHAT, messageId: "m1" }]);
  });

  it("D8: view once can't wait in the queue, and the queue holds 20", async () => {
    e2.keyStatus.mockResolvedValue("waiting");
    respond = server({ [ChatEvents.ClientHello]: () => helloOk({ roster: [{ participantId: ME, state: "active", online: true }] }) });
    await open();
    s.sendMessage("v", { burnAfterReading: true });
    for (let i = 0; i < 21; i++) s.sendMessage(`q${i}`);
    await tick(10);
    expect(st().messages[0]).toMatchObject({ sendFailed: true, failReason: "view_once" });
    expect(st().messages.filter((m) => m.queued)).toHaveLength(20);
    expect(st().messages.at(-1)).toMatchObject({ sendFailed: true, failReason: "full" });
    // Retry goes under the queue's rules: still full before the contact joins.
    s.retryMessage(st().messages.at(-1)!.clientMessageId!);
    expect(st().messages.at(-1)).toMatchObject({ sendFailed: true, failReason: "full" });
    s.retryMessage("unknown");
  });
});

describe("review fixes", () => {
  it("a run of failed hellos shows its notice once, and again after a success", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    let fail = true;
    respond = server({ [ChatEvents.ClientHello]: () => (fail ? { ok: false, code: "INTERNAL" } : helloOk()) });
    s = new ChatSession(CHAT);
    const notices: string[] = [];
    s.onNotice((x) => notices.push(x.kind));
    dispose = s.start();
    await vi.advanceTimersByTimeAsync(16_000);
    expect(notices).toEqual(["unreachable"]);
    fail = false;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(st().status).toBe("connected");
    fail = true;
    sock.disconnect().connect();
    await vi.advanceTimersByTimeAsync(10);
    expect(notices).toEqual(["unreachable", "unreachable"]);
  });

  it("D8: a view-once message in flight on a dropped socket becomes Not sent, not queued", async () => {
    respond = server({ [ChatEvents.SendMessage]: () => new Promise(() => undefined) });
    await open();
    s.sendMessage("v", { burnAfterReading: true });
    await tick();
    sock.disconnect().connect();
    await tick();
    expect(st().messages[0]).toMatchObject({ sendFailed: true, queued: false, pending: false });
    expect(st().messages[0]?.failReason).toBeUndefined();
  });

  it("a reconnect while encrypting puts the message back in the queue, and it goes after the hello", async () => {
    let release!: (v: string) => void;
    e2.encryptOutgoing.mockImplementationOnce(() => new Promise((r) => (release = r)));
    await open();
    s.sendMessage("slow");
    await tick();
    sock.disconnect();
    sock.connect();
    release("enc:slow");
    await tick();
    expect(sock.sent(ChatEvents.SendMessage)).toHaveLength(1);
    expect(st().messages[0]).toMatchObject({ pending: false, sendFailed: false, messageId: expect.stringMatching(/^srv-/) as unknown });
  });

  it("view once with an unreachable contact is a plain Not sent that can be retried", async () => {
    await open();
    sock.disconnect();
    s.sendMessage("v", { burnAfterReading: true });
    await tick();
    expect(st().messages[0]).toMatchObject({ sendFailed: true });
    expect(st().messages[0]?.failReason).toBeUndefined();
  });

  it("COR-3: a decrypt storage error is marked retrying and tried again on the tick", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    e2.decryptIncoming.mockRejectedValueOnce(new DOMException("closed", "InvalidStateError"));
    s = new ChatSession(CHAT);
    dispose = s.start();
    await vi.advanceTimersByTimeAsync(10);
    sock.fire(ChatEvents.MessageCreated, env("m1"));
    await vi.advanceTimersByTimeAsync(10);
    expect(st().messages[0]).toMatchObject({ plaintext: null, retrying: true });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(st().messages[0]).toMatchObject({ plaintext: "text:m1", retrying: undefined });
  });
});

describe("incoming", () => {
  it("decrypts in order, uses the cache for repeats, and leaves our own text alone", async () => {
    await open();
    sock.fire(ChatEvents.MessageCreated, env("m1"));
    sock.fire(ChatEvents.MessageCreated, env("m1"));
    sock.fire(ChatEvents.MessageCreated, env("own", { senderDeviceId: ME }));
    sock.fire(ChatEvents.MessageCreated, env("plain", { bodyType: "plaintext" }));
    await tick();
    expect(e2.decryptIncoming).toHaveBeenCalledTimes(1);
    expect(st().messages.map((m) => [m.messageId, m.plaintext, m.unreadable ?? false])).toEqual([
      ["m1", "text:m1", false],
      ["own", null, true],
    ]);
  });

  it("a failed decrypt only drops that message: nothing is sent or deleted, and the next one decrypts", async () => {
    e2.decryptIncoming.mockResolvedValueOnce({ kind: "failed", code: "E2EE_DECRYPT_FAILED" });
    await open();
    const emitted = sock.emitted.length;
    sock.fire(ChatEvents.MessageCreated, env("bad"));
    await tick();
    expect(st().messages[0]).toMatchObject({ messageId: "bad", plaintext: null, unreadable: true });
    expect(sock.emitted.slice(emitted)).toEqual([]);
    expect(e2.forgetChat).not.toHaveBeenCalled();
    expect(st().refusal).toBeNull();
    sock.fire(ChatEvents.MessageCreated, env("good"));
    await tick();
    expect(st().messages.map((m) => [m.messageId, m.plaintext])).toEqual([
      ["bad", null],
      ["good", "text:good"],
    ]);
    expect(st().status).toBe("connected");
  });

  it("events before the hello ack wait for its sync (P-A5)", async () => {
    let release!: (v: unknown) => void;
    respond = server({ [ChatEvents.ClientHello]: () => new Promise((r) => (release = r)) });
    await open();
    sock.fire(ChatEvents.MessageCreated, env("live"));
    sock.fire(ChatEvents.MessageDeleted, { chatId: CHAT, messageId: "old", requesterDeviceId: THEM, deletedAt: "" });
    release(helloOk({ messages: [env("old")] }));
    await tick();
    expect(st().messages.map((m) => m.messageId)).toEqual(["live"]);
  });

  it("COR-10: control messages and reactions are hidden in the chat's database; a resync never shows them", async () => {
    e2.loadLocal.mockResolvedValue({ hidden: ["was-hidden", "hidden-cmid"], burns: [] });
    e2.decryptIncoming.mockImplementation((_c: string, _f: string, body: string) =>
      Promise.resolve(
        body === "body:ctl"
          ? { kind: "control" }
          : { kind: "text", text: body === "body:r" ? JSON.stringify({ _brnrReaction: { emoji: "🔥", targetMessageId: "m1" } }) : "t", message: {}, messageKey: new Uint8Array(1) },
      ),
    );
    respond = server({ [ChatEvents.ClientHello]: () => helloOk({ messages: [env("was-hidden"), env("x", { clientMessageId: "hidden-cmid" }), env("m1")] }) });
    await open();
    expect(st().messages.map((m) => m.messageId)).toEqual(["m1"]);
    sock.fire(ChatEvents.MessageCreated, env("ctl"));
    sock.fire(ChatEvents.MessageCreated, env("r"));
    await tick();
    expect(st().messages.map((m) => m.messageId)).toEqual(["m1"]);
    expect(st().reactions.get("m1")?.get(THEM)).toBe("🔥");
    expect(e2.saveLocal).toHaveBeenLastCalledWith(CHAT, { hidden: expect.arrayContaining(["ctl", "r"]) as unknown, burns: [], deletes: [] });
  });

  it("presence, left, typing, seen and nicknames reach the state", async () => {
    await open();
    sock.fire(ChatEvents.TypingStart, {});
    expect(st().isPeerTyping).toBe(true);
    sock.fire(ChatEvents.TypingStop, {});
    sock.fire(ChatEvents.MessageSeen, { chatId: CHAT, messageId: "m1", seenAt: "" });
    // Nicknames come inside E2EE now, as a hidden control (cf-backend plan, Blind storage).
    e2.decryptIncoming.mockResolvedValueOnce({ kind: "control", accepted: false, text: nicknameControl("Sam") });
    sock.fire(ChatEvents.MessageCreated, env("nick"));
    sock.fire(ChatEvents.Presence, { participantId: THEM, online: false });
    await tick();
    expect(st()).toMatchObject({ isPeerTyping: false, peerSeenMessageId: "m1", peerNickname: "Sam", peer: { online: false } });
    sock.fire(ChatEvents.ParticipantLeft, { participantId: THEM });
    expect(st().peer?.state).toBe("left");
    const notices: string[] = [];
    s.onNotice((x) => notices.push(x.kind));
    sock.fire(ChatEvents.Error, { code: "RATE_LIMITED" });
    sock.fire(ChatEvents.Error, { code: "NOT_READY" });
    expect(notices).toEqual(["rate_limited"]);
    sock.fire("connect_error");
    expect(st().status).toBe("error");
  });

  it("messages leave the screen when they expire, on server time (D6)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    respond = server({ [ChatEvents.ClientHello]: () => helloOk({ messages: [env("m1", { expiresAt: new Date(Date.now() + 5_000).toISOString() })] }) });
    s = new ChatSession(CHAT);
    dispose = s.start();
    await vi.advanceTimersByTimeAsync(10);
    expect(st().messages).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(st().messages).toHaveLength(0);
  });

  it("ZCOR-3: a wall clock behind the timer when it fires re-arms instead of leaving the message up", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    respond = server({ [ChatEvents.ClientHello]: () => helloOk({ messages: [env("m1", { expiresAt: new Date(Date.now() + 5_000).toISOString() })] }) });
    s = new ChatSession(CHAT);
    dispose = s.start();
    await vi.advanceTimersByTimeAsync(10);
    expect(st().messages).toHaveLength(1);
    // The wall clock slews 2 ms back; timers don't follow it.
    vi.setSystemTime(Date.now() - 2);
    await vi.advanceTimersByTimeAsync(4_990);
    expect(st().messages).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(10);
    expect(st().messages).toHaveLength(0);
  });
});

describe("view once (COR-9)", () => {
  it("a burn while offline waits for the next hello, and a resync never shows the message", async () => {
    respond = server({ [ChatEvents.ClientHello]: () => helloOk({ messages: [env("v", { burnAfterReading: true })] }) });
    await open();
    sock.disconnect();
    s.burnMessage("v");
    // A text-free tombstone keeps its place until the chat is next loaded.
    expect(st().messages).toEqual([expect.objectContaining({ messageId: "v", burned: true, plaintext: "" })]);
    expect(sock.sent(ChatEvents.MessageBurn)).toEqual([]);
    expect(e2.saveLocal).toHaveBeenLastCalledWith(CHAT, { hidden: [], burns: ["v"], deletes: [] });
    sock.connect();
    await tick();
    expect(st().messages).toEqual([]);
    expect(sock.sent(ChatEvents.MessageBurn)).toEqual([{ chatId: CHAT, messageId: "v" }]);
    expect(e2.saveLocal).toHaveBeenLastCalledWith(CHAT, { hidden: ["v"], burns: [], deletes: [] });
  });

  it("CQ-1, A11Y-13: the 2 s starts on reveal, in the session, so no re-render can restart it", async () => {
    await open();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const notices: string[] = [];
    s.onNotice((n) => notices.push(n.kind));
    sock.fire(ChatEvents.MessageCreated, env("v", { burnAfterReading: true }));
    await vi.advanceTimersByTimeAsync(10);
    expect(st().messages.map((m) => m.messageId)).toEqual(["v"]);
    await vi.advanceTimersByTimeAsync(5_000); // shown, not revealed: nothing burns
    expect(sock.sent(ChatEvents.MessageBurn)).toEqual([]);
    s.revealViewOnce("v");
    expect(st().revealed).toEqual(new Set(["v"]));
    // Final from the tap: on disk before the 2 s, so a reload can't bring it back.
    expect(e2.saveLocal).toHaveBeenLastCalledWith(CHAT, expect.objectContaining({ burns: ["v"] }));
    // The contact keeps typing: state changes every 300 ms.
    for (let i = 0; i < 6; i++) {
      sock.fire(i % 2 ? ChatEvents.TypingStop : ChatEvents.TypingStart, { chatId: CHAT });
      await vi.advanceTimersByTimeAsync(300);
    }
    s.revealViewOnce("v"); // a second tap doesn't restart it
    await vi.advanceTimersByTimeAsync(1_999 - 1_800);
    expect(sock.sent(ChatEvents.MessageBurn)).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(sock.sent(ChatEvents.MessageBurn)).toEqual([{ chatId: CHAT, messageId: "v" }]);
    expect(st().messages).toEqual([expect.objectContaining({ messageId: "v", burned: true, plaintext: "" })]);
    s.revealViewOnce("nope");
    s.revealViewOnce("v");
  });

  it("leaving the page during the countdown burns at once; a view-once message is never reportable", async () => {
    await open();
    sock.fire(ChatEvents.MessageCreated, env("v", { burnAfterReading: true }));
    await tick();
    expect(s.getReportableMessages()).toEqual([]);
    s.revealViewOnce("v");
    dispose();
    expect(sock.sent(ChatEvents.MessageBurn)).toEqual([{ chatId: CHAT, messageId: "v" }]);
  });

  it("C3: view once in their plaintext holds when the server strips the envelope's flag", async () => {
    await open();
    sock.fire(ChatEvents.MessageCreated, env("v", { body: '{"_brnrViewOnce":"secret"}' }));
    await tick();
    expect(st().messages[0]).toMatchObject({ messageId: "v", plaintext: "secret", burnAfterReading: true });
    expect(s.getReportableMessages()).toEqual([]);
  });

  it("our view-once message shows Burned when the contact opens it", async () => {
    e2.loadLocal.mockResolvedValue({ hidden: [], burns: ["other"] });
    await open();
    s.sendMessage("secret", { burnAfterReading: true });
    await tick();
    const id = firstMessage().messageId;
    sock.fire(ChatEvents.MessageDeleted, { chatId: CHAT, messageId: id, requesterDeviceId: THEM, deletedAt: "" });
    sock.fire(ChatEvents.MessageDeleted, { chatId: CHAT, messageId: "other", requesterDeviceId: THEM, deletedAt: "" });
    expect(st().messages[0]).toMatchObject({ burned: true });
  });
});

describe("reactions (COR-12, CQ-18)", () => {
  it("shows at once, one per person, and rolls back if it can't be sent", async () => {
    let ok = true;
    respond = server({ [ChatEvents.SendMessage]: () => (ok ? { ok: true, messageId: "rx", createdAt: "", expiresAt: "", serverNow: Date.now() } : { ok: false, code: "RATE_LIMITED" }) });
    await open();
    s.sendReaction("🔥", "m1");
    expect(st().reactions.get("m1")?.get(ME)).toBe("🔥");
    await tick();
    ok = false;
    s.sendReaction("😂", "m1");
    expect(st().reactions.get("m1")?.get(ME)).toBe("😂");
    await tick();
    expect(st().reactions.get("m1")?.get(ME)).toBe("🔥");
    expect(sock.sent(ChatEvents.SendMessage)[0]).toMatchObject({ body: expect.stringContaining("_brnrReaction") as unknown });
  });

  it("does nothing while offline, and rolls back when encryption isn't possible", async () => {
    await open();
    sock.disconnect();
    s.sendReaction("🔥", "m1");
    expect(st().reactions.size).toBe(0);
    sock.connect();
    await tick();
    e2.encryptOutgoing.mockResolvedValueOnce(null);
    s.sendReaction("🔥", "m1");
    await tick();
    expect(st().reactions.size).toBe(0);
  });
});

describe("ending", () => {
  it("COR-8, SEC-7: a live Ended clears the screen and deletes everything local", async () => {
    sessionStorage.setItem("brnr.chat", CHAT);
    hist.state = { usr: { chatId: CHAT }, key: "k" };
    await open();
    sock.fire(ChatEvents.Ended, { reason: "wiped", by: THEM });
    await tick();
    expect(st()).toMatchObject({ refusal: { kind: "ended", reason: "wiped", by: "contact" }, messages: [], status: "disconnected" });
    expect(e2.forgetChat).toHaveBeenCalledWith(CHAT);
    expect(sessionStorage.getItem("brnr.chat")).toBeNull();
    expect(hist.state).toEqual({ usr: null, key: "k" });
  });

  it("COR-8: the chat ends at chatEndsAt on server time, and is forgotten", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    respond = server({ [ChatEvents.ClientHello]: () => helloOk({ chatEndsAt: Date.now() + 60_000 }) });
    s = new ChatSession(CHAT);
    dispose = s.start();
    await vi.advanceTimersByTimeAsync(10);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(st().refusal).toEqual({ kind: "ended", reason: "expired", by: null });
    expect(e2.forgetChat).toHaveBeenCalledWith(CHAT);
  });

  it("SEC-7: a wipe waits for the server, then clears this tab's storage too", async () => {
    sessionStorage.setItem("brnr.chat", CHAT);
    await open();
    expect(await s.panicWipe()).toBe(true);
    expect(st().refusal).toEqual({ kind: "ended", reason: "wiped", by: "you" });
    expect(e2.forgetChat).toHaveBeenCalled();
    expect(sessionStorage.getItem("brnr.chat")).toBeNull();
  });

  it("a wipe the server refuses, or while offline, keeps everything", async () => {
    respond = server({ [ChatEvents.PanicWipe]: () => ({ ok: false, code: "INTERNAL" }), [ChatEvents.Leave]: () => DROP });
    await open();
    expect(await s.panicWipe()).toBe(false);
    expect(await s.leaveChat()).toBe(false);
    sock.disconnect();
    expect(await s.panicWipe()).toBe(false);
    expect(await s.leaveChat()).toBe(false);
    expect(e2.forgetChat).not.toHaveBeenCalled();
  });

  it("leave deletes everything local after the server agrees", async () => {
    await open();
    expect(await s.leaveChat()).toBe(true);
    expect(e2.forgetChat).toHaveBeenCalledTimes(1);
  });

  it("a seat moved to another tab stops this one", async () => {
    await open();
    sock.fire(ChatEvents.SeatMoved, {});
    expect(st().refusal).toEqual({ kind: "moved" });
    s.retryConnection();
    s.sendMessage("x");
    await tick();
    expect(st().messages).toEqual([]);
  });

  it("a forget blocked by another tab still ends the chat here", async () => {
    e2.forgetChat.mockRejectedValue(new Error("FORGET_BLOCKED"));
    await open();
    sock.fire(ChatEvents.Ended, { reason: "left" });
    await tick();
    expect(st().refusal).toEqual({ kind: "ended", reason: "left", by: null });
  });
});

describe("small actions", () => {
  it("typing start once, stop after a pause; read receipts; nicknames", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    s = new ChatSession(CHAT);
    dispose = s.start();
    await vi.advanceTimersByTimeAsync(10);
    s.typingStart();
    s.typingStart();
    expect(sock.sent(ChatEvents.TypingStart)).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(sock.sent(ChatEvents.TypingStop)).toHaveLength(1);
    s.typingStop();
    s.sendReadReceipt("m1");
    expect(sock.sent(ChatEvents.MessageSeen)[0]).toMatchObject({ chatId: CHAT, messageId: "m1" });
    s.setNickname("  Ash  ");
    expect(st().myNickname).toBe("Ash");
    // A hidden E2EE control, never a socket field: the room refuses set_nickname.
    await vi.advanceTimersByTimeAsync(10);
    expect(sock.sent(ChatEvents.SetNickname)).toEqual([]);
    expect(sock.sent(ChatEvents.SendMessage)[0]).toMatchObject({ chatId: CHAT, body: `enc:${nicknameControl("Ash")}` });
  });

  it("reports only the contact's messages this tab decrypted, up to a message", async () => {
    respond = server({ [ChatEvents.ClientHello]: () => helloOk({ messages: [env("a"), env("b"), env("c")] }) });
    await open();
    s.sendMessage("mine");
    await tick();
    expect(s.getReportableMessages().map((m) => m.envelopeId)).toEqual(["a", "b", "c"]);
    expect(s.getReportableMessages("b").map((m) => m.envelopeId)).toEqual(["a", "b"]);
    expect(s.getReportableMessages("zzz")).toEqual([]);
    await s.sendReport("SPAM", s.getReportableMessages("a"), "note");
    expect(api.submitReport).toHaveBeenCalledWith(CHAT, "sec", "SPAM", [expect.objectContaining({ envelopeId: "a", plaintext: "text:a" })], "note");
    await expect(s.sendReport("SPAM", [])).rejects.toThrow("NOTHING_TO_REPORT");
  });

  it("does nothing before it has a seat", async () => {
    s = new ChatSession(CHAT);
    s.sendMessage("x");
    s.setNickname("x");
    s.typingStart();
    await expect(s.sendReport("SPAM", [])).rejects.toThrow("NO_ACTIVE_CHAT");
  });

  it("dispose stops listening; a new start resets the state", async () => {
    await open();
    s.sendMessage("x");
    await tick();
    const unsub = s.subscribe(() => undefined);
    unsub();
    dispose();
    expect(sock.connected).toBe(false);
    dispose = s.start();
    expect(st().messages).toEqual([]);
    await settle();
    await tick();
    expect(st().status).toBe("connected");
  });
});

describe("on the room socket (cf-backend S5)", () => {
  it("close codes 4404 and 4410 end the chat here, and nothing reconnects", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    // A rejoin whose chat is gone: the room says CHAT_NOT_FOUND before any hello ack, then 4404.
    respond = server({ [ChatEvents.ClientHello]: () => new Promise(() => undefined) });
    s = new ChatSession(CHAT);
    dispose = s.start();
    await vi.advanceTimersByTimeAsync(10);
    sock.fire(ChatEvents.Error, { code: "CHAT_NOT_FOUND" });
    sock.disconnect(4404);
    await vi.advanceTimersByTimeAsync(10);
    expect(st().refusal).toEqual({ kind: "gone" });
    expect(e2.endSeat).toHaveBeenCalledWith(CHAT, { kind: "gone" });
    await vi.advanceTimersByTimeAsync(120_000);
    expect(sock.sent(ChatEvents.ClientHello)).toHaveLength(1);
    expect(sock.active).toBe(false);
    dispose();

    // A bare 4404, with no CHAT_NOT_FOUND before it, is just as final.
    vi.clearAllMocks();
    s = new ChatSession(CHAT);
    dispose = s.start();
    await vi.advanceTimersByTimeAsync(10);
    sock.disconnect(4404);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(st().refusal).toEqual({ kind: "gone" });
    expect(sock.sent(ChatEvents.ClientHello)).toHaveLength(1);
    dispose();

    // An ended chat that only closes with 4410 still ends here; the room's CHAT_ENDED names the
    // reason when it comes first, including the budget's `limit`.
    for (const [first, refusal] of [
      [null, { kind: "ended", reason: "expired", by: null }],
      [{ code: "CHAT_ENDED", reason: "limit" }, { kind: "ended", reason: "limit", by: null }],
    ] as const) {
      vi.clearAllMocks();
      s = new ChatSession(CHAT);
      dispose = s.start();
      await vi.advanceTimersByTimeAsync(10);
      if (first) sock.fire(ChatEvents.Error, first);
      sock.disconnect(4410);
      await vi.advanceTimersByTimeAsync(120_000);
      expect(st().refusal).toEqual(refusal);
      expect(sock.sent(ChatEvents.ClientHello)).toHaveLength(1);
      dispose();
    }
  });

  it("a hello refused because the chat used up its budget shows the limit refusal", async () => {
    respond = server({ [ChatEvents.ClientHello]: () => ({ ok: false, code: "CHAT_ENDED", reason: "limit" }) });
    await open();
    expect(st().refusal).toEqual({ kind: "ended", reason: "limit", by: null });
  });

  it("early events wait for the hello ack, and nothing but the hello goes out before it", async () => {
    let release!: (v: unknown) => void;
    respond = server({ [ChatEvents.ClientHello]: () => new Promise((r) => (release = r)) });
    await open();
    // The room closes a socket whose first frame isn't a hello: no typing, receipt, send or nickname yet.
    s.typingStart();
    s.sendReadReceipt("m1");
    s.setNickname("Ash");
    s.sendMessage("early");
    sock.fire(ChatEvents.Presence, { participantId: THEM, online: false });
    sock.fire(ChatEvents.MessageCreated, env("live"));
    await tick();
    expect(sock.emitted.map(([ev]) => ev)).toEqual([ChatEvents.ClientHello]);
    expect(st().peer).toBeNull();
    release(helloOk());
    await tick(10);
    // The presence that came before the ack wins over the sync's roster.
    expect(st().peer).toMatchObject({ participantId: THEM, online: false });
    expect(st().messages.map((m) => m.plaintext)).toEqual(["early", "text:live"]);
    expect(sock.sent(ChatEvents.SendMessage).map((p) => p.body)).toEqual([`enc:${nicknameControl("Ash")}`, "enc:early"]);
  });

  it("a send whose ack was lost to a dropped connection is resent with the same clientMessageId", async () => {
    let n = 0;
    respond = server({
      [ChatEvents.SendMessage]: () =>
        ++n === 1 ? new Promise(() => undefined) : { ok: true, messageId: "srv-1", createdAt: "", expiresAt: new Date(Date.now() + 1e6).toISOString(), serverNow: Date.now() },
    });
    await open();
    s.sendMessage("x");
    await tick();
    expect(firstMessage()).toMatchObject({ pending: true });
    // The room's socket drops mid-send; socket.ts reconnects it.
    sock.disconnect(1006);
    sock.connect();
    await tick(10);
    const sends = sock.sent(ChatEvents.SendMessage);
    expect(sends).toHaveLength(2);
    expect(sends[1]?.clientMessageId).toBe(sends[0]?.clientMessageId);
    expect(st().messages).toEqual([expect.objectContaining({ messageId: "srv-1", plaintext: "x", pending: false })]);
  });

  it("the nickname control is not resent on a hello while it is still in the room (S5 review F1)", async () => {
    let ids: string[] = [];
    respond = server({ [ChatEvents.ClientHello]: () => ({ ...helloOk(), sync: { ids, messages: [], serverNow: Date.now() } }) });
    await open();
    s.setNickname("Ash");
    await tick();
    const controls = () => sock.sent(ChatEvents.SendMessage).filter((p) => p.body === `enc:${nicknameControl("Ash")}`);
    expect(controls()).toHaveLength(1);
    ids = [`srv-${seq}`];
    for (let i = 0; i < 3; i++) {
      sock.disconnect(1006);
      sock.connect();
      await tick(10);
      sock.fire(ChatEvents.Presence, { participantId: THEM, online: true });
      await tick();
    }
    expect(sock.sent(ChatEvents.ClientHello)).toHaveLength(4);
    expect(controls()).toHaveLength(1);
  });

  it("the nickname control is resent once when a hello's sync no longer holds it (S5 review F1)", async () => {
    let ids: string[] = [];
    respond = server({ [ChatEvents.ClientHello]: () => ({ ...helloOk(), sync: { ids, messages: [], serverNow: Date.now() } }) });
    await open();
    s.setNickname("Ash");
    await tick();
    const controls = () => sock.sent(ChatEvents.SendMessage).filter((p) => p.body === `enc:${nicknameControl("Ash")}`);
    expect(controls()).toHaveLength(1);
    // Expired: the next sync lacks it, so it goes once more; that copy is then live.
    sock.disconnect(1006);
    sock.connect();
    await tick(10);
    expect(controls()).toHaveLength(2);
    ids = [`srv-${seq}`];
    sock.disconnect(1006);
    sock.connect();
    await tick(10);
    expect(controls()).toHaveLength(2);
  });

  it("read receipts go as 'seen through': 200 messages seen at once make few frames, and the last id wins (S5 review F2a)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    const many = Array.from({ length: 200 }, (_, i) => env(`m${i}`));
    respond = server({ [ChatEvents.ClientHello]: () => helloOk({ messages: many }) });
    s = new ChatSession(CHAT);
    dispose = s.start();
    await vi.advanceTimersByTimeAsync(10);
    expect(st().messages).toHaveLength(200);
    // One observer pass over the whole screen, newest last.
    for (const m of many) expect(s.sendReadReceipt(m.messageId)).toBe(true);
    // Older ids after a newer one add nothing.
    expect(s.sendReadReceipt("m3")).toBe(true);
    await vi.advanceTimersByTimeAsync(5_000);
    const seen = sock.sent(ChatEvents.MessageSeen);
    expect(seen.length).toBeLessThanOrEqual(2);
    expect(seen.at(-1)?.messageId).toBe("m199");
    // Spread over a minute, one a quarter second: the room's 60 a minute is never passed.
    const more = Array.from({ length: 240 }, (_, i) => env(`n${i}`));
    for (const m of more) sock.fire(ChatEvents.MessageCreated, m);
    await vi.advanceTimersByTimeAsync(10);
    const before = seen.length;
    for (const m of more) {
      s.sendReadReceipt(m.messageId);
      await vi.advanceTimersByTimeAsync(250);
    }
    await vi.advanceTimersByTimeAsync(5_000);
    const after = sock.sent(ChatEvents.MessageSeen);
    expect(after.length - before).toBeLessThanOrEqual(60);
    expect(after.at(-1)?.messageId).toBe("n239");
  });

  it("pending burns and deletes go a few at a time after a hello and per retry tick, and none is dropped (S5 review F2b)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    const burns = Array.from({ length: 15 }, (_, i) => `b${i}`);
    const deletes = Array.from({ length: 15 }, (_, i) => `d${i}`);
    e2.loadLocal.mockResolvedValue({ hidden: [], burns, deletes });
    s = new ChatSession(CHAT);
    dispose = s.start();
    await vi.advanceTimersByTimeAsync(10);
    const sent = () => [...sock.sent(ChatEvents.MessageBurn), ...sock.sent(ChatEvents.DeleteMessage)].map((p) => p.messageId);
    // The room's "other" limit (hello, bundle, delete, burn) is 10 a minute; it closes on the 21st.
    expect(sent().length).toBeGreaterThan(0);
    expect(sent().length).toBeLessThanOrEqual(6);
    // The first retry tick comes just under a minute after the hello's batch: it sends nothing.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sent().length).toBeLessThanOrEqual(6);
    // Every "other" frame on this socket, sampled each second: never more than 8 in a minute.
    const OTHER = [ChatEvents.ClientHello, ChatEvents.PrekeyBundlePublish, ChatEvents.DeleteMessage, ChatEvents.MessageBurn] as string[];
    const others = () => sock.emitted.filter(([ev]) => OTHER.includes(ev)).length;
    const counts = [others()];
    for (let second = 1; second <= 360; second++) {
      await vi.advanceTimersByTimeAsync(1_000);
      counts.push(others());
    }
    expect(counts[0]).toBeLessThanOrEqual(8);
    for (let i = 60; i < counts.length; i++) expect(counts[i]! - counts[i - 60]!).toBeLessThanOrEqual(8);
    expect(new Set(sent())).toEqual(new Set([...burns, ...deletes]));
    expect(sent()).toHaveLength(30);
    expect(e2.saveLocal).toHaveBeenLastCalledWith(CHAT, expect.objectContaining({ burns: [], deletes: [] }));
  });

  it("the nickname goes again when the peer comes online after its control expired (S5 review round 2)", async () => {
    let expiresAt = new Date(Date.now() + 3_600_000).toISOString();
    respond = server({
      [ChatEvents.ClientHello]: () => helloOk({ roster: [{ participantId: ME, state: "active", online: true }, peer("active", false)] }),
      [ChatEvents.SendMessage]: () => ({ ok: true, messageId: `srv-${++seq}`, createdAt: new Date().toISOString(), expiresAt, serverNow: Date.now() }),
    });
    await open();
    expiresAt = new Date(Date.now() - 1_000).toISOString();
    s.setNickname("Ash");
    await tick();
    const controls = () => sock.sent(ChatEvents.SendMessage).filter((p) => p.body === `enc:${nicknameControl("Ash")}`);
    expect(controls()).toHaveLength(1);
    // No new hello: the socket stayed up while the room let the control expire.
    expiresAt = new Date(Date.now() + 3_600_000).toISOString();
    sock.fire(ChatEvents.Presence, { participantId: THEM, online: true });
    await tick();
    expect(controls()).toHaveLength(2);
    expect(sock.sent(ChatEvents.ClientHello)).toHaveLength(1);
    // The new copy is live: the next time they come online, nothing goes.
    sock.fire(ChatEvents.Presence, { participantId: THEM, online: false });
    sock.fire(ChatEvents.Presence, { participantId: THEM, online: true });
    await tick();
    expect(controls()).toHaveLength(2);
  });

  it("a peer that reloads after the nickname control expired still shows the nickname", async () => {
    let saved: unknown = { hidden: [], burns: [] };
    e2.saveLocal.mockImplementation((_c: string, view: unknown) => ((saved = view), Promise.resolve()));
    e2.loadLocal.mockImplementation(() => Promise.resolve(saved));
    e2.decryptIncoming.mockResolvedValueOnce({ kind: "control", accepted: false, text: nicknameControl("Sam") });
    await open();
    sock.fire(ChatEvents.MessageCreated, env("nick"));
    await tick();
    expect(st().peerNickname).toBe("Sam");
    expect(st().messages).toEqual([]);
    dispose();
    // The reload's sync no longer holds the control (it expired on the server).
    // The new run waits for the old one's seat lock (as in "dispose stops listening").
    await open();
    await settle();
    expect(st().peerNickname).toBe("Sam");
    expect(e2.decryptIncoming).toHaveBeenCalledTimes(1);
  });

  it("the nickname goes as a hidden control when set, not again when the peer comes online while it is live, and comes back after a reload", async () => {
    let saved: unknown = { hidden: [], burns: [] };
    e2.saveLocal.mockImplementation((_c: string, view: unknown) => ((saved = view), Promise.resolve()));
    e2.loadLocal.mockImplementation(() => Promise.resolve(saved));
    respond = server({ [ChatEvents.ClientHello]: () => helloOk({ roster: [{ participantId: ME, state: "active", online: true }, peer("active", false)] }) });
    await open();
    s.setNickname("Ash");
    await tick();
    const controls = () => sock.sent(ChatEvents.SendMessage).filter((p) => p.body === `enc:${nicknameControl("Ash")}`);
    expect(controls()).toHaveLength(1);
    // The stored control is still live, so it reaches them in their own sync: coming online sends nothing.
    sock.fire(ChatEvents.Presence, { participantId: THEM, online: true });
    await tick();
    expect(controls()).toHaveLength(1);
    // Hidden: a resync never shows it.
    expect(st().messages).toEqual([]);
    dispose();
    await open();
    await settle();
    expect(st().myNickname).toBe("Ash");
  });
});

describe("typing within the room's limit (C11, S6)", () => {
  it("a sent message takes no stop; at most 10 typing frames a minute, each start with its stop; theirs ends at their message", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    s = new ChatSession(CHAT);
    dispose = s.start();
    await vi.advanceTimersByTimeAsync(10);
    const starts = () => sock.sent(ChatEvents.TypingStart).length;
    const stops = () => sock.sent(ChatEvents.TypingStop).length;
    // Typing, then send: the message tells them we stopped (the Composer's stop comes after).
    s.typingStart();
    s.sendMessage("hi");
    s.typingStop();
    await vi.advanceTimersByTimeAsync(10);
    expect([starts(), stops()]).toEqual([1, 0]);
    // Twelve bursts in a minute: 9 more frames fit the 10, as 4 whole start-and-stop pairs.
    for (let i = 0; i < 12; i++) {
      s.typingStart();
      await vi.advanceTimersByTimeAsync(2_000);
    }
    expect([starts(), stops()]).toEqual([5, 4]);
    // A minute after those, there is room again.
    await vi.advanceTimersByTimeAsync(60_000);
    s.typingStart();
    expect(starts()).toBe(6);
    // Their message ends their typing here.
    sock.fire(ChatEvents.TypingStart, {});
    expect(st().isPeerTyping).toBe(true);
    sock.fire(ChatEvents.MessageCreated, env("x"));
    await vi.advanceTimersByTimeAsync(10);
    expect(st().isPeerTyping).toBe(false);
  });

  it("a message the room refuses sends the stop it would have carried (S6 review)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    respond = server({ [ChatEvents.SendMessage]: () => ({ ok: false, code: "RATE_LIMITED" }) });
    s = new ChatSession(CHAT);
    dispose = s.start();
    await vi.advanceTimersByTimeAsync(10);
    s.typingStart();
    s.sendMessage("refused");
    s.typingStop();
    await vi.advanceTimersByTimeAsync(10);
    expect(sock.sent(ChatEvents.TypingStop)).toHaveLength(1);
  });

  it("a stop dropped while away goes after the next hello (S6 review)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    s = new ChatSession(CHAT);
    dispose = s.start();
    await vi.advanceTimersByTimeAsync(10);
    s.typingStart();
    sock.disconnect(1006);
    s.typingStop();
    expect(sock.sent(ChatEvents.TypingStop)).toHaveLength(0);
    sock.connect();
    await vi.advanceTimersByTimeAsync(10);
    expect(sock.sent(ChatEvents.TypingStop)).toHaveLength(1);
    // Once: the next hello has nothing left to close.
    sock.disconnect(1006);
    sock.connect();
    await vi.advanceTimersByTimeAsync(10);
    expect(sock.sent(ChatEvents.TypingStop)).toHaveLength(1);
  });

  it("a message that can't go now still sends the stop", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    s = new ChatSession(CHAT);
    dispose = s.start();
    await vi.advanceTimersByTimeAsync(10);
    s.typingStart();
    e2.keyStatus.mockResolvedValue("waiting");
    s.sendMessage("queued");
    await vi.advanceTimersByTimeAsync(10);
    expect(sock.sent(ChatEvents.TypingStop)).toHaveLength(1);
  });
});

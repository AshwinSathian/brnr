// The room socket (socket.ts) against a stand-in WebSocket: frames, acks, backoff, ping, and the
// close codes that end reconnecting (cf-backend plan, S5 and C10).
import { ACK_EVENT, ChatEvents, RoomCloseCode, roomRef, roomSocketPath } from "@brnr/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

class FakeWebSocket {
  static all: FakeWebSocket[] = [];
  readonly url: string;
  readonly protocols: string[];
  sent: string[] = [];
  closedWith: number | null = null;
  onopen: ((e: Event) => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  constructor(url: string | URL, protocols: string[] = []) {
    this.url = String(url);
    this.protocols = protocols;
    FakeWebSocket.all.push(this);
  }
  send(text: string) {
    this.sent.push(text);
  }
  close(code?: number) {
    this.closedWith = code ?? 1000;
  }
  // The server's side.
  open() {
    this.onopen?.(new Event("open"));
  }
  receive(frame: unknown) {
    this.onmessage?.({ data: typeof frame === "string" ? frame : JSON.stringify(frame) });
  }
  serverClose(code: number) {
    this.onclose?.({ code });
  }
  frames() {
    return this.sent.filter((t) => t !== "ping").map((t) => JSON.parse(t) as { id?: number; ev: string; data: unknown });
  }
}
const last = () => FakeWebSocket.all[FakeWebSocket.all.length - 1]!;

vi.stubGlobal("WebSocket", FakeWebSocket);
vi.stubGlobal("location", { href: "https://chat.example/start" });

const { RoomSocket, retryDelay, PING_EVERY_MS, PONG_WAIT_MS, RETRY_MIN_MS, RETRY_MAX_MS } = await import("./socket");
const CHAT = "abcdefghjkmn";
const PATH = roomSocketPath(await roomRef(CHAT));
/** Waits until `n` WebSockets were made: the first open works out the roomRef (WebCrypto) first. */
async function sockets(n: number) {
  while (FakeWebSocket.all.length < n) await new Promise((r) => setImmediate(r));
}

let s: InstanceType<typeof RoomSocket>;
let log: string[];
function make() {
  s = new RoomSocket(CHAT);
  log = [];
  s.on("connect", () => log.push(`connect ${s.id}`));
  s.on("disconnect", (code) => log.push(`disconnect ${code}`));
  s.on("connect_error", (code) => log.push(`connect_error ${code}`));
  return s;
}

beforeEach(() => {
  FakeWebSocket.all = [];
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
});
afterEach(() => {
  s?.disconnect();
  vi.useRealTimers();
});

describe("frames", () => {
  it("opens wss on this origin's room path, and is connected only once it opens", async () => {
    make().connect();
    await sockets(1);
    expect(PATH).not.toContain(CHAT);
    expect(last().url).toBe(`wss://chat.example${PATH}`);
    expect(s).toMatchObject({ connected: false, active: true });
    last().open();
    expect(s.connected).toBe(true);
    expect(log).toEqual([`connect ${s.id}`]);
    vi.stubGlobal("location", { href: "http://127.0.0.1:4175/chat" });
    const plain = new RoomSocket(CHAT).connect();
    await sockets(2);
    expect(last().url).toBe(`ws://127.0.0.1:4175${PATH}`);
    plain.disconnect();
    vi.stubGlobal("location", { href: "https://chat.example/start" });
  });

  it("emit sends {ev, data}; a request sends {id, ev, data} and resolves with its own ack", async () => {
    make().connect();
    await sockets(1);
    last().open();
    s.emit(ChatEvents.TypingStart, { chatId: "c", participantId: "p" });
    const a = s.request(ChatEvents.Leave, { chatId: "c" }, 1000);
    const b = s.request(ChatEvents.PanicWipe, { chatId: "c" }, 1000);
    const [typing, leave, wipe] = last().frames();
    expect(typing).toEqual({ ev: ChatEvents.TypingStart, data: { chatId: "c", participantId: "p" } });
    expect(leave).toMatchObject({ ev: ChatEvents.Leave, data: { chatId: "c" } });
    expect(wipe?.id).not.toBe(leave?.id);
    last().receive({ id: wipe!.id, ev: ACK_EVENT, data: { ok: false, code: "INTERNAL" } });
    last().receive({ id: leave!.id, ev: ACK_EVENT, data: { ok: true } });
    expect(await a).toEqual({ ok: true });
    expect(await b).toEqual({ ok: false, code: "INTERNAL" });
  });

  it("room events reach their listeners until they are removed; once fires once; pong is no event", async () => {
    make().connect();
    await sockets(1);
    last().open();
    const seen: unknown[] = [];
    const fn = (p: unknown) => seen.push(["on", p]);
    s.on(ChatEvents.Presence, fn);
    s.once(ChatEvents.Presence, (p) => seen.push(["once", p]));
    last().receive({ ev: ChatEvents.Presence, data: { participantId: "x", online: true } });
    last().receive("pong");
    s.off(ChatEvents.Presence, fn);
    last().receive({ ev: ChatEvents.Presence, data: { participantId: "x", online: false } });
    expect(seen).toEqual([
      ["on", { participantId: "x", online: true }],
      ["once", { participantId: "x", online: true }],
    ]);
  });

  it("off() removes a listener added with once(), as panicWipe relies on (red team, S5 review)", async () => {
    make().connect();
    await sockets(1);
    last().open();
    const onEnded = vi.fn();
    s.once(ChatEvents.Ended, onEnded);
    s.off(ChatEvents.Ended, onEnded);
    last().receive({ ev: ChatEvents.Ended, data: { reason: "wiped" } });
    expect(onEnded).not.toHaveBeenCalled();
    // A once() not taken back still fires once.
    s.once(ChatEvents.Ended, onEnded);
    last().receive({ ev: ChatEvents.Ended, data: { reason: "wiped" } });
    last().receive({ ev: ChatEvents.Ended, data: { reason: "wiped" } });
    expect(onEnded).toHaveBeenCalledTimes(1);
  });

  it("a malformed frame from the server is dropped, and the socket keeps working (red team, S5 review)", async () => {
    make().connect();
    await sockets(1);
    last().open();
    const seen = vi.fn();
    s.on(ChatEvents.Presence, seen);
    for (const bad of ["not json", "null", "42", '"text"', "[]", '{"data":1}', '{"ev":7}'])
      expect(() => last().receive(bad), bad).not.toThrow();
    expect(s.connected).toBe(true);
    last().receive({ ev: ChatEvents.Presence, data: { participantId: "x", online: true } });
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it("nothing goes out before the socket opens or after it closes: emits are dropped and requests refused", async () => {
    make().connect();
    s.emit(ChatEvents.TypingStart, { chatId: "c", participantId: "p" });
    await expect(s.request(ChatEvents.Leave, { chatId: "c" }, 1000)).rejects.toThrow("not connected");
    await sockets(1);
    s.emit(ChatEvents.TypingStart, { chatId: "c", participantId: "p" });
    expect(last().sent).toEqual([]);
    last().open();
    last().serverClose(1006);
    s.emit(ChatEvents.TypingStart, { chatId: "c", participantId: "p" });
    await expect(s.request(ChatEvents.Leave, { chatId: "c" }, 1000)).rejects.toThrow("not connected");
    expect(last().sent).toEqual([]);
  });
});

describe("acks", () => {
  it("a request with no ack in time rejects, and a late ack changes nothing", async () => {
    make().connect();
    await sockets(1);
    last().open();
    const p = s.request(ChatEvents.Leave, { chatId: "c" }, 10_000);
    const settled = vi.fn();
    p.then(settled, settled);
    await vi.advanceTimersByTimeAsync(9_999);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await expect(p).rejects.toThrow("timeout");
    last().receive({ id: last().frames()[0]!.id, ev: ACK_EVENT, data: { ok: true } });
    expect(s.connected).toBe(true);
  });

  it("a close rejects every request still waiting, at once", async () => {
    make().connect();
    await sockets(1);
    last().open();
    const p = s.request(ChatEvents.Leave, { chatId: "c" }, 10_000);
    last().serverClose(1006);
    await expect(p).rejects.toThrow("closed");
  });
});

describe("reconnect", () => {
  it("the backoff runs from 1 s, doubling, and never past 30 s", () => {
    const delays = Array.from({ length: 12 }, (_, n) => retryDelay(n));
    expect(delays.slice(0, 6)).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 30_000]);
    expect(Math.min(...delays)).toBe(RETRY_MIN_MS);
    expect(Math.max(...delays)).toBe(RETRY_MAX_MS);
    expect(retryDelay(1_000)).toBe(30_000);
  });

  it("a dropped socket reconnects after the backoff, and each failed try waits longer", async () => {
    make().connect();
    await sockets(1);
    last().open();
    last().serverClose(1006);
    expect(log).toEqual([`connect c1`, "disconnect 1006"]);
    expect(s).toMatchObject({ connected: false, active: true, id: undefined });
    expect(FakeWebSocket.all).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(999);
    expect(FakeWebSocket.all).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(FakeWebSocket.all).toHaveLength(2);
    // It never opens: the next try waits 2 s, then 4 s.
    last().serverClose(1006);
    expect(log.at(-1)).toBe("connect_error 1006");
    await vi.advanceTimersByTimeAsync(1_999);
    expect(FakeWebSocket.all).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(FakeWebSocket.all).toHaveLength(3);
    last().serverClose(1006);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(FakeWebSocket.all).toHaveLength(4);
    last().open();
    expect(log.at(-1)).toBe("connect c2");
  });

  it("a connection that lasted starts the backoff over at 1 s; one closed at once doesn't", async () => {
    make().connect();
    await sockets(1);
    for (let i = 0; i < 3; i++) {
      last().open();
      last().serverClose(1008);
      await vi.advanceTimersByTimeAsync(RETRY_MAX_MS);
    }
    // Opened and closed straight away three times: 1, 2 and 4 s, so the fourth try waits 8 s.
    last().open();
    last().serverClose(1008);
    const before = FakeWebSocket.all.length;
    await vi.advanceTimersByTimeAsync(7_999);
    expect(FakeWebSocket.all).toHaveLength(before);
    await vi.advanceTimersByTimeAsync(1);
    last().open();
    await vi.advanceTimersByTimeAsync(RETRY_MAX_MS);
    last().serverClose(1006);
    await vi.advanceTimersByTimeAsync(RETRY_MIN_MS);
    expect(FakeWebSocket.all).toHaveLength(before + 2);
  });

  for (const code of [RoomCloseCode.NotFound, RoomCloseCode.Ended]) {
    it(`close code ${code} ends reconnecting`, async () => {
      make().connect();
      await sockets(1);
      last().open();
      last().serverClose(code);
      expect(log.at(-1)).toBe(`disconnect ${code}`);
      expect(s.active).toBe(false);
      await vi.advanceTimersByTimeAsync(10 * RETRY_MAX_MS);
      expect(FakeWebSocket.all).toHaveLength(1);
    });
  }

  it("disconnect closes the socket and stops reconnecting; connect opens again at once", async () => {
    make().connect();
    await sockets(1);
    last().open();
    s.disconnect();
    expect(last().closedWith).toBe(1000);
    expect(log).toEqual(["connect c1", "disconnect 1000"]);
    expect(s).toMatchObject({ connected: false, active: false });
    // The browser's own close event for it comes later and is ignored.
    last().serverClose(1000);
    await vi.advanceTimersByTimeAsync(10 * RETRY_MAX_MS);
    expect(FakeWebSocket.all).toHaveLength(1);
    s.disconnect().connect();
    await sockets(2);
    // connect() while already trying is a no-op; disconnect().connect() skips a pending backoff.
    last().serverClose(1006);
    s.connect();
    await new Promise((r) => setImmediate(r));
    expect(FakeWebSocket.all).toHaveLength(2);
    s.disconnect().connect();
    await sockets(3);
  });
});

describe("ping", () => {
  it("sends a text ping every 60 s while open, and none once closed", async () => {
    make().connect();
    await sockets(1);
    await vi.advanceTimersByTimeAsync(PING_EVERY_MS);
    expect(last().sent).toEqual([]);
    last().open();
    await vi.advanceTimersByTimeAsync(PING_EVERY_MS - 1);
    expect(last().sent).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(last().sent).toEqual(["ping"]);
    last().receive("pong");
    await vi.advanceTimersByTimeAsync(PING_EVERY_MS);
    expect(last().sent).toEqual(["ping", "ping"]);
    const ws = last();
    ws.serverClose(RoomCloseCode.Ended);
    await vi.advanceTimersByTimeAsync(3 * PING_EVERY_MS);
    expect(ws.sent).toEqual(["ping", "ping"]);
  });

  it("a ping with no pong within PONG_WAIT_MS drops the connection and reconnects (review C11)", async () => {
    make().connect();
    await sockets(1);
    last().open();
    await vi.advanceTimersByTimeAsync(PING_EVERY_MS + PONG_WAIT_MS - 1);
    expect(log).toEqual(["connect c1"]);
    await vi.advanceTimersByTimeAsync(1);
    expect(log).toEqual(["connect c1", "disconnect 1006"]);
    expect(last().closedWith).toBe(1000);
    await vi.advanceTimersByTimeAsync(RETRY_MAX_MS);
    await sockets(2);
  });
});

describe("seat proof", () => {
  it("offers the room subprotocol and the seat's proof, and nothing without a secret (review W2)", async () => {
    new RoomSocket(CHAT, "s".repeat(43)).connect();
    await sockets(1);
    expect(last().protocols).toEqual(["brnr.v1", `brnr.seat.${"s".repeat(43)}`]);
    make().connect();
    await sockets(2);
    expect(last().protocols).toEqual([]);
  });

  it("retryNow skips the backoff but never aborts a handshake under way (review C10)", async () => {
    make().connect();
    await sockets(1);
    s.retryNow();
    s.retryNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(FakeWebSocket.all).toHaveLength(1);
    last().serverClose(1006);
    s.retryNow();
    await sockets(2);
    expect(FakeWebSocket.all).toHaveLength(2);
  });
});

describe("network", () => {
  it("going offline drops the connection at once; back online, the next try goes without the backoff (C11, S6)", async () => {
    const net = new EventTarget();
    vi.stubGlobal("addEventListener", net.addEventListener.bind(net));
    vi.stubGlobal("removeEventListener", net.removeEventListener.bind(net));
    try {
      make().connect();
      await sockets(1);
      last().open();
      // A dead socket can stay open long after the network went: offline closes it now.
      net.dispatchEvent(new Event("offline"));
      expect(log).toEqual(["connect c1", "disconnect 1006"]);
      expect(FakeWebSocket.all[0]!.closedWith).not.toBeNull();
      expect(s).toMatchObject({ connected: false, active: true });
      // Still offline, a try fails and the backoff grows as usual: the next would wait 2 s.
      await vi.advanceTimersByTimeAsync(1_000);
      await sockets(2);
      last().serverClose(1006);
      // Online: the next try goes now.
      net.dispatchEvent(new Event("online"));
      await sockets(3);
      last().open();
      expect(log.at(-1)).toBe("connect c2");
      // Online while connected changes nothing; after disconnect() neither event acts.
      net.dispatchEvent(new Event("online"));
      s.disconnect();
      net.dispatchEvent(new Event("offline"));
      net.dispatchEvent(new Event("online"));
      await vi.advanceTimersByTimeAsync(60_000);
      expect(FakeWebSocket.all).toHaveLength(3);
    } finally {
      vi.stubGlobal("addEventListener", undefined);
      vi.stubGlobal("removeEventListener", undefined);
    }
  });

  it("a chat that ended stops listening to the network too (C11, S6)", async () => {
    const net = new EventTarget();
    vi.stubGlobal("addEventListener", net.addEventListener.bind(net));
    vi.stubGlobal("removeEventListener", net.removeEventListener.bind(net));
    try {
      make().connect();
      await sockets(1);
      last().open();
      last().serverClose(RoomCloseCode.Ended);
      net.dispatchEvent(new Event("online"));
      await vi.advanceTimersByTimeAsync(60_000);
      expect(FakeWebSocket.all).toHaveLength(1);
    } finally {
      vi.stubGlobal("addEventListener", undefined);
      vi.stubGlobal("removeEventListener", undefined);
    }
  });
});

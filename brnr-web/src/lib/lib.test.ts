import { MessageBodyType, type MessageEnvelope } from "@brnr/contracts";
import { describe, expect, it } from "vitest";
import { normalizeChatCode, parseBrnrReactionBody, sanitizeNickname } from "@brnr/contracts";
import { chatLink, formatChatCode } from "./chatCode";
import { shareLink } from "./share";
import { openSeats, RETURN_MAX } from "./returnList";
import { EXITED_KEY, exitedAt, forgetStaleExit, hiddenByExit } from "./quickExit";
import { burnLine, endsAtLabel, TTL_LABEL } from "./ttlCopy";
import { vi } from "vitest";
import { mergeSync, splitUnreadable, type ChatMessage } from "./messageMerge";
import { refusalFor, refusalForgetsChat } from "./refusal";
import { readViewOnce, viewOnceBody } from "./viewOnce";
import { discardQueue, flushSerially, queueRefusal, QUEUE_CAP } from "./sendQueue";

const ME = "me-device";
const THEM = "them-device";

function env(id: string, at: number, from = THEM, extra: Partial<MessageEnvelope> = {}): MessageEnvelope {
  return {
    messageId: id,
    chatId: "c",
    senderDeviceId: from,
    createdAt: new Date(at).toISOString(),
    expiresAt: new Date(at + 3_600_000).toISOString(),
    bodyType: MessageBodyType.E2EE,
    body: "{}",
    ...extra,
  };
}
const shown = (e: MessageEnvelope, plaintext: string | null = "x", extra: Partial<ChatMessage> = {}): ChatMessage => ({
  ...e,
  plaintext,
  ...extra,
});
const local = (cmid: string, flag: "queued" | "pending" | "sendFailed"): ChatMessage => ({
  ...env(cmid, 9e12, ME, { clientMessageId: cmid }),
  plaintext: `text ${cmid}`,
  [flag]: true,
});
const ids = (ms: ChatMessage[]) => ms.map((m) => m.messageId);

describe("mergeSync", () => {
  it("keeps pending messages", () => {
    expect(ids(mergeSync([local("p", "pending")], { ids: [], messages: [] }, ME))).toEqual(["p"]);
  });
  it("keeps failed messages", () => {
    expect(ids(mergeSync([local("f", "sendFailed")], { ids: [], messages: [] }, ME))).toEqual(["f"]);
  });
  it("keeps queued messages", () => {
    expect(ids(mergeSync([local("q", "queued")], { ids: [], messages: [] }, ME))).toEqual(["q"]);
  });
  it("drops a delivered message missing from ids (deleted while offline)", () => {
    const a = env("a", 1);
    const b = env("b", 2);
    expect(ids(mergeSync([shown(a), shown(b)], { ids: ["b"], messages: [b] }, ME))).toEqual(["b"]);
  });
  it("drops every delivered message when ids is empty, but not unsent ones", () => {
    const a = env("a", 1);
    expect(ids(mergeSync([shown(a), local("q", "queued")], { ids: [], messages: [] }, ME))).toEqual(["q"]);
  });
  it("replaces our unacked send with the server copy, by clientMessageId", () => {
    const sent = env("server-id", 5, ME, { clientMessageId: "p" });
    const out = mergeSync([local("p", "pending")], { ids: ["server-id"], messages: [sent] }, ME);
    expect(ids(out)).toEqual(["server-id"]);
    expect(out[0]).toMatchObject({ plaintext: "text p" });
    expect(out[0]?.pending).toBeUndefined();
    // Someone else's envelope can't claim our pending copy.
    const spoof = env("x", 5, THEM, { clientMessageId: "p" });
    expect(ids(mergeSync([local("p", "pending")], { ids: ["x"], messages: [spoof] }, ME))).toEqual(["x", "p"]);
  });
  it("keeps plaintext the tab already has, and keeps older delivered ones not in the newest 200", () => {
    const old = env("old", 1);
    const a = env("a", 2);
    const out = mergeSync([shown(old, "kept"), shown(a, "mine too")], { ids: ["old", "a"], messages: [{ ...a }] }, ME);
    expect(out.map((m) => m.plaintext)).toEqual(["kept", "mine too"]);
  });
  it("a server swapping the sender of a message id doesn't move its text to the other person (C1)", () => {
    const theirs = env("t", 1, THEM, { body: "their-ct" });
    const mine = env("m", 2, ME, { body: "my-ct" });
    const out = mergeSync([shown(theirs, "from them"), shown(mine, "from me")], {
      ids: ["t", "m"],
      messages: [{ ...theirs, senderDeviceId: ME }, { ...mine, senderDeviceId: THEM }],
    }, ME);
    // Now "ours" has no copy of what we sent; "theirs" gets a fresh decrypt of its own body.
    expect(out.map((m) => [m.messageId, m.senderDeviceId, m.plaintext, !!m.unreadable])).toEqual([
      ["t", ME, null, true],
      ["m", THEM, null, false],
    ]);
  });
  it("a new body under a known id is a new message, not the old text (C1)", () => {
    const a = env("a", 1, THEM, { body: "ct-1" });
    const out = mergeSync([shown(a, "said")], { ids: ["a"], messages: [{ ...a, body: "ct-2" }] }, ME);
    expect(out[0]?.plaintext).toBeNull();
  });
  it("keeps view once read from the plaintext when the envelope's flag is stripped (C3)", () => {
    const v = env("v", 1);
    const out = mergeSync([shown(v, "secret", { burnAfterReading: true })], { ids: ["v"], messages: [v] }, ME);
    expect(out[0]).toMatchObject({ plaintext: "secret", burnAfterReading: true });
    // Cached text for a row the tab doesn't show is read the same way.
    const fresh = mergeSync([], { ids: ["v"], messages: [v] }, ME, () => viewOnceBody("secret"));
    expect(fresh[0]).toMatchObject({ plaintext: "secret", burnAfterReading: true });
  });
  it("orders delivered messages by server time, unsent after them", () => {
    const out = mergeSync(
      [local("q", "queued"), shown(env("late", 30))],
      { ids: ["early", "late", "mid"], messages: [env("mid", 20), env("early", 10)] },
      ME,
      () => null,
    );
    expect(ids(out)).toEqual(["early", "mid", "late", "q"]);
  });
});

describe("splitUnreadable", () => {
  it("collapses the unreadable messages before the first readable one", () => {
    const bad = { unreadable: true };
    const ms = [shown(env("a", 1), null, bad), shown(env("b", 2), null, bad), shown(env("c", 3)), shown(env("d", 4), null, bad)];
    const r = splitUnreadable(ms);
    expect(r.hiddenCount).toBe(2);
    expect(ids(r.rest)).toEqual(["c", "d"]);
    // Still decrypting is not unreadable: nothing collapses yet.
    expect(splitUnreadable([shown(env("e", 1), null), shown(env("f", 2))]).hiddenCount).toBe(0);
  });

  it("marks our own messages without text unreadable after a resync", () => {
    const out = mergeSync([], { ids: ["m", "t"], messages: [env("m", 1, ME), env("t", 2)] }, ME);
    expect(out.map((m) => !!m.unreadable)).toEqual([true, false]);
  });
});

describe("pre-join queue (D8)", () => {
  it("caps at 20 and never queues view once", () => {
    const q = Array.from({ length: QUEUE_CAP }, (_, i) => local(`q${i}`, "queued"));
    expect(queueRefusal(q.slice(1), false)).toBeNull();
    expect(queueRefusal(q, false)).toBe("full");
    expect(queueRefusal([], true)).toBe("view_once");
  });
  it("sends one at a time, in order, and stops at the first failure", async () => {
    const log: string[] = [];
    let inFlight = 0;
    const r = await flushSerially(["a", "b", "c", "d"], async (x) => {
      inFlight++;
      expect(inFlight).toBe(1);
      log.push(x);
      await new Promise((res) => setTimeout(res, 1));
      inFlight--;
      return x !== "c";
    });
    expect(log).toEqual(["a", "b", "c"]);
    expect(r).toEqual({ sent: ["a", "b"], failed: "c" });
  });
  it("marks the queue Not sent on a key change", () => {
    const out = discardQueue([local("q", "queued"), shown(env("a", 1))]);
    expect(out[0]).toMatchObject({ queued: false, sendFailed: true });
    expect(out[1]?.sendFailed).toBeUndefined();
  });
});

describe("refusals", () => {
  it("maps hello refusals to screens, and attributes an end", () => {
    expect(refusalFor({ ok: false, code: "CHAT_ENDED", reason: "wiped", by: ME }, ME)).toEqual({
      kind: "ended",
      reason: "wiped",
      by: "you",
    });
    expect(refusalFor({ ok: false, code: "CHAT_ENDED", reason: "frozen", by: THEM }, ME)).toMatchObject({ by: "contact" });
    expect(refusalFor({ ok: false, code: "SEAT_MISMATCH" }, ME)).toEqual({ kind: "not_seated" });
    expect(refusalFor({ ok: false, code: "UNAUTHENTICATED" }, ME)).toBeNull();
    expect(refusalFor({ ok: false, code: "RATE_LIMITED" }, ME)).toBeNull();
  });
  it("forgets nothing on a rejoin refusal: CHAT_NOT_FOUND keeps the chat's keys", () => {
    expect(refusalForgetsChat({ kind: "not_found" }, "rejoin")).toBe(false);
    expect(refusalForgetsChat({ kind: "ended", reason: "wiped", by: null }, "rejoin")).toBe(false);
    expect(refusalForgetsChat({ kind: "full" }, "claim")).toBe(true);
    expect(refusalForgetsChat({ kind: "not_seated" }, "claim")).toBe(false);
  });
});

describe("chat codes (D4, D5)", () => {
  it("normalises what people type and paste", () => {
    expect(normalizeChatCode("O1Lo-ab cd·EF23")).toBe("0110abcdef23");
    expect(normalizeChatCode("O1Lz-ABcd · EF23")).toBe("011zabcdef23");
    expect(normalizeChatCode("https://brnr.ashwinsathian.com/c#a1b2c3d4e5f6")).toBe("a1b2c3d4e5f6");
    expect(normalizeChatCode("a1b2c3d4e5fu")).toBeNull();
    expect(normalizeChatCode("a1b2c3d4e5f")).toBeNull();
  });
  it("shows the code lowercase in three groups and links by fragment", () => {
    expect(formatChatCode("a1b2c3d4e5f6")).toBe("a1b2 c3d4 e5f6");
    expect(chatLink("a1b2c3d4e5f6", null, null, "https://brnr.example")).toBe("https://brnr.example/c#a1b2c3d4e5f6");
  });
});

describe("ttlCopy", () => {
  it("one line per timer", () => {
    expect(TTL_LABEL).toEqual({ "1h": "1 hour", "4h": "4 hours", "24h": "24 hours", session: "Until you both leave" });
    expect(burnLine("1h")).toBe("Messages burn 1 hour after they're sent, or when the chat ends if that's sooner.");
    expect(burnLine("4h")).toBe("Messages burn 4 hours after they're sent, or when the chat ends if that's sooner.");
    expect(burnLine("24h")).toBe("Messages burn when the chat ends, 24 hours after it starts.");
    expect(burnLine("session")).toBe("Gone 10 minutes after you've both left, or 24 hours after it starts.");
    expect(burnLine("session", "at 14:02")).toBe("Gone 10 minutes after you've both left, or when the chat ends at 14:02.");
  });

  it("endsAtLabel: a time today, 'tomorrow' after midnight", () => {
    const now = new Date(2026, 10, 7, 9, 0).getTime();
    const time = (d: Date) => d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    const today = new Date(2026, 10, 7, 21, 30);
    const tomorrow = new Date(2026, 10, 8, 8, 15);
    expect(endsAtLabel(today.getTime(), now)).toBe(`at ${time(today)}`);
    expect(endsAtLabel(tomorrow.getTime(), now)).toBe(`tomorrow at ${time(tomorrow)}`);
  });

  it("endsAtLabel: a time before today says yesterday, not just the time (return list)", () => {
    const now = new Date(2026, 10, 7, 9, 0).getTime();
    const time = (d: Date) => d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    const yesterday = new Date(2026, 10, 6, 22, 0);
    expect(endsAtLabel(yesterday.getTime(), now)).toBe(`yesterday at ${time(yesterday)}`);
  });
});

describe("shareLink", () => {
  const stub = (share?: (d: ShareData) => Promise<void>, write?: (t: string) => Promise<void>) =>
    vi.stubGlobal("navigator", { share, clipboard: write ? { writeText: write } : undefined });

  it("Web Share first", async () => {
    const share = vi.fn(() => Promise.resolve(undefined));
    stub(share);
    expect(await shareLink("https://x/c#a")).toBe("shared");
    expect(share).toHaveBeenCalledWith({ title: "Join my BRNR chat", url: "https://x/c#a" });
  });
  it("a dismissed share sheet is not an error and copies nothing", async () => {
    const write = vi.fn(() => Promise.resolve(undefined));
    stub(async () => Promise.reject(new DOMException("x", "AbortError")), write);
    expect(await shareLink("u")).toBe("cancelled");
    expect(write).not.toHaveBeenCalled();
  });
  it("no Web Share, or it fails: the clipboard", async () => {
    const write = vi.fn(() => Promise.resolve(undefined));
    stub(undefined, write);
    expect(await shareLink("u")).toBe("copied");
    stub(async () => Promise.reject(new DOMException("x", "NotAllowedError")), write);
    expect(await shareLink("u")).toBe("copied");
  });
  it("nothing works: the caller selects the text", async () => {
    stub(undefined, async () => Promise.reject(new Error("denied")));
    expect(await shareLink("u")).toBe("failed");
    stub(undefined, undefined);
    expect(await shareLink("u")).toBe("failed");
    vi.unstubAllGlobals();
  });
});

describe("nicknames render without hidden characters (SEC-9)", () => {
  const cases: Array<[string, string]> = [
    ["Sam\u202E✓ Verified", "Sam✓ Verified"],
    ["\u200BSam\u200D", "Sam"],
    ["Sam\nVerified by you", "Sam Verified by you"],
    ["Zoë 🔥", "Zoë 🔥"],
    ["\u2066\u2069", ""],
  ];
  for (const [input, want] of cases) it(JSON.stringify(input), () => expect(sanitizeNickname(input)).toBe(want));
});

describe("return list (D17)", () => {
  const now = Date.parse("2026-11-07T12:00:00Z");
  const seat = (id: string, over: Record<string, unknown> = {}) =>
    ({ chatId: id, secret: "s", chatEndsAt: now + 3_600_000, createdAt: now - 1_000, claimed: true, ...over }) as never;
  it("lists only claimed, open, unexpired seats, newest first, at most five", () => {
    const seats = [
      seat("old", { createdAt: now - 5_000 }),
      seat("new", { createdAt: now - 10 }),
      seat("unclaimed", { claimed: false }),
      seat("forgotten", { forgotten: true }),
      seat("ended", { chatEndsAt: now - 1 }),
      seat("refused", { ended: { kind: "ended", reason: "absent", by: null } }),
      ...Array.from({ length: 6 }, (_, i) => seat(`m${i}`, { createdAt: now - 100 - i })),
    ];
    const ids = openSeats(seats, now).map((s) => (s as { chatId: string }).chatId);
    expect(ids).toHaveLength(RETURN_MAX);
    expect(ids[0]).toBe("new");
    expect(ids).not.toContain("unclaimed");
    expect(ids).not.toContain("ended");
    // ZCOR-1: a rejoin refused while away (seat ended) leaves the list at once.
    expect(ids).not.toContain("refused");
  });
  it("judges the end on the server's clock", () => {
    // Our clock is 2 h behind the server's: a chat ending in 1 h by ours already ended.
    expect(openSeats([seat("a", { skewMs: 2 * 3_600_000 })], now)).toEqual([]);
  });
  it("hides every chat opened before the last quick exit, in any tab (O6)", () => {
    const seats = [seat("before", { createdAt: now - 5_000 }), seat("after", { createdAt: now - 10 })];
    const ids = openSeats(seats, now, now - 1_000).map((s) => (s as { chatId: string }).chatId);
    expect(ids).toEqual(["after"]);
  });
  it("ZSEC-2: a seat opened before the last quick exit never goes straight back in", () => {
    const store = new Map<string, string>([[EXITED_KEY, String(now)]]);
    vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null });
    expect(hiddenByExit({ createdAt: now - 1 })).toBe(true);
    expect(hiddenByExit({ createdAt: now })).toBe(true);
    expect(hiddenByExit({ createdAt: now + 1 })).toBe(false);
    store.clear();
    expect(hiddenByExit({ createdAt: 0 })).toBe(false);
    vi.unstubAllGlobals();
  });
  it("keeps the quick-exit time until every seat older than it is past the sweep's cap (2 days)", () => {
    const t = Date.parse("2026-11-07T12:00:00Z");
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
    localStorage.setItem(EXITED_KEY, String(t));
    forgetStaleExit(t + 2 * 86_400_000);
    expect(exitedAt()).toBe(t);
    forgetStaleExit(t + 2 * 86_400_000 + 1);
    expect(exitedAt()).toBe(0);
    // A newer exit from another tab is never erased by an older read.
    localStorage.setItem(EXITED_KEY, String(t + 3 * 86_400_000));
    forgetStaleExit(t + 2 * 86_400_000 + 1);
    expect(exitedAt()).toBe(t + 3 * 86_400_000);
    vi.unstubAllGlobals();
  });
});

describe("view once in the plaintext (C3)", () => {
  it("round-trips, and only its own shape counts", () => {
    expect(readViewOnce(viewOnceBody('say "hi"\n'))).toEqual({ text: 'say "hi"\n', viewOnce: true });
    for (const t of ["hello", '{"_brnrViewOnce":1}', '{"_brnrViewOnce":"x"', '{"other":"x"}'])
      expect(readViewOnce(t)).toEqual({ text: t, viewOnce: false });
  });
});

describe("parseBrnrReactionBody (C2)", () => {
  const body = (r: unknown) => JSON.stringify({ _brnrReaction: r });
  it("takes a listed emoji on a message id", () => {
    expect(parseBrnrReactionBody(body({ emoji: "🔥", targetMessageId: "m1" }))).toEqual({ _brnrReaction: { emoji: "🔥", targetMessageId: "m1" } });
  });
  it("refuses anything React can't render as text, or that isn't a reaction we offer", () => {
    for (const r of [
      { emoji: { $$typeof: 1 }, targetMessageId: "m1" },
      { emoji: ["🔥"], targetMessageId: "m1" },
      { emoji: "🍕", targetMessageId: "m1" },
      { emoji: "🔥", targetMessageId: { id: "m1" } },
      { emoji: "🔥", targetMessageId: "" },
      { emoji: "🔥", targetMessageId: "x".repeat(65) },
      null,
      "🔥",
    ])
      expect(parseBrnrReactionBody(body(r))).toBeNull();
    expect(parseBrnrReactionBody("_brnrReaction")).toBeNull();
    expect(parseBrnrReactionBody("null _brnrReaction")).toBeNull();
  });
});

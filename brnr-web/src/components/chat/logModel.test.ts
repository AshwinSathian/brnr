import { describe, expect, it } from "vitest";
import type { ChatMessage } from "../../chat/state";
import { buildRows, isEmojiOnly, linkTokens, seenThrough } from "./logModel";

const ME = "me";
const t0 = Date.parse("2026-12-04T10:00:00.000Z");
const m = (id: string, from: string, atMs: number): ChatMessage => ({
  messageId: id,
  chatId: "c",
  senderDeviceId: from,
  createdAt: new Date(t0 + atMs).toISOString(),
  expiresAt: new Date(t0 + 3_600_000).toISOString(),
  bodyType: "e2ee",
  body: "x",
  plaintext: id,
});

describe("buildRows", () => {
  it("groups one sender's messages under two minutes apart; a gap or the other person starts a run", () => {
    const rows = buildRows([m("a", ME, 0), m("b", ME, 60_000), m("c", ME, 200_000), m("d", "them", 201_000)], ME);
    expect(rows.map((r) => [r.msg.messageId, r.isFirst, r.isLast])).toEqual([
      ["a", true, false],
      ["b", false, true],
      ["c", true, true],
      ["d", true, true],
    ]);
    expect(rows.map((r) => r.mine)).toEqual([true, true, true, false]);
  });

  it("a new day starts a new run, with its date", () => {
    const late = { ...m("a", ME, 0), createdAt: new Date(2026, 11, 3, 23, 59, 30).toISOString() };
    const early = { ...m("b", ME, 0), createdAt: new Date(2026, 11, 4, 0, 0, 10).toISOString() };
    const [x, y] = buildRows([late, early], ME);
    expect(x).toMatchObject({ isLast: true });
    expect(y).toMatchObject({ isFirst: true });
    expect(y!.date).toBeTruthy();
  });
});

describe("seenThrough", () => {
  const ms = [m("a", ME, 0), m("b", "them", 1), m("c", ME, 2)];
  it("is the seen message's index, so every earlier message of ours counts as seen", () => {
    expect(seenThrough(ms, "c")).toBe(2);
    expect(seenThrough(ms, "a")).toBe(0);
  });
  it("is -1 for nothing seen or an id that isn't here", () => {
    expect(seenThrough(ms, null)).toBe(-1);
    expect(seenThrough(ms, "zz")).toBe(-1);
  });
});

describe("isEmojiOnly", () => {
  it.each([
    ["🔥", true],
    ["🔥🔥🔥", true],
    [" ❤️ 😂 ", true],
    ["👩🏽‍💻", true],
    ["🇮🇳", true],
    ["🔥🔥🔥🔥", false],
    ["ok 🔥", false],
    ["123", false],
    ["#", false],
    ["", false],
  ])("%j → %s", (text, want) => expect(isEmojiOnly(text)).toBe(want));
  it("null is not emoji", () => expect(isEmojiOnly(null)).toBe(false));
});

describe("linkTokens", () => {
  it("splits http(s) links out of the text", () => {
    expect(linkTokens("see https://example.com/a?b=1 now")).toEqual([
      { text: "see " },
      { text: "https://example.com/a?b=1", href: "https://example.com/a?b=1" },
      { text: " now" },
    ]);
  });
  it("leaves trailing punctuation as text, but keeps a paren the link opened", () => {
    expect(linkTokens("go to http://a.io/x.")).toEqual([{ text: "go to " }, { text: "http://a.io/x", href: "http://a.io/x" }, { text: "." }]);
    expect(linkTokens("(https://en.wikipedia.org/wiki/Fuse_(explosives))")).toEqual([
      { text: "(" },
      { text: "https://en.wikipedia.org/wiki/Fuse_(explosives)", href: "https://en.wikipedia.org/wiki/Fuse_(explosives)" },
      { text: ")" },
    ]);
  });
  it("never links other schemes", () => {
    for (const t of ["javascript:alert(1)", "data:text/html,x", "file:///etc/passwd", "ftp://x.io"]) expect(linkTokens(t)).toEqual([{ text: t }]);
  });
  it("plain text is one token", () => expect(linkTokens("hello")).toEqual([{ text: "hello" }]));
  it("shows where a link goes: punycode for a look-alike host, no bidi override (C4)", () => {
    // U+0430 is a Cyrillic "a".
    expect(linkTokens("https://\u0430pple.com/x")).toEqual([{ text: "https://xn--pple-43d.com/x", href: "https://xn--pple-43d.com/x" }]);
    expect(linkTokens("https://example.com/\u202Egpj.exe")).toEqual([
      { text: "https://example.com/%E2%80%AEgpj.exe", href: "https://example.com/%E2%80%AEgpj.exe" },
    ]);
  });
});
